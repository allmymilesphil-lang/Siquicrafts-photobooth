/*
 * Reads a USB touchscreen on macOS and prints its touches, so the booth can use them without moving the mouse pointer.
 *
 * macOS has one pointer. While this runs it holds the touchscreen for itself ("seize"), so taps no longer reach macOS as
 * mouse events; the booth passes them to its own window instead (src/main/touch/directTouch.ts).
 *
 * Output, one line each:
 *   access denied            Input Monitoring is not allowed for the booth app yet
 *   ready                    looking for the touchscreen
 *   open                     touchscreen found and held
 *   busy <code>              found, but it could not be held (another touch app has it)
 *   gone                     unplugged
 *   down|move|up <x> <y>     one finger, 0 to 1 from the top left corner
 * It stops when its input closes, so the touchscreen is given back even if the booth app crashes.
 *
 * Built on the booth Mac by scripts/package-mac.mjs:
 *   clang -O2 -Wall native/touch-reader.c -framework IOKit -framework CoreFoundation -o touch-reader
 */
#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/hid/IOHIDKeys.h>
#include <IOKit/hid/IOHIDLib.h>
#include <IOKit/hid/IOHIDManager.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

enum { PAGE_DESKTOP = 0x01, PAGE_BUTTON = 0x09, PAGE_DIGITIZER = 0x0D };
enum { USAGE_X = 0x30, USAGE_Y = 0x31, USAGE_TIP = 0x42, USAGE_FINGER = 0x22, USAGE_TOUCHSCREEN = 0x04 };

/* One finger. The booth needs no more, and this kind of touchscreen sends no more to a Mac. */
static double pos_x, pos_y;
static bool touching, was_touching, moved;
static uint64_t report_time;
static IOHIDElementRef finger; /* the finger collection being followed; NULL on touchscreens that act as a mouse */

static void say(const char *line) {
  puts(line);
  fflush(stdout);
}

/* The values of one report arrive one by one. They are printed together once the report is complete. */
static void flush_report(void) {
  const char *kind = NULL;
  if (touching && !was_touching) kind = "down";
  else if (!touching && was_touching) kind = "up";
  else if (touching && moved) kind = "move";
  was_touching = touching;
  moved = false;
  if (!touching) finger = NULL;
  if (!kind) return;
  printf("%s %.5f %.5f\n", kind, pos_x, pos_y);
  fflush(stdout);
}

static void before_waiting(CFRunLoopObserverRef observer, CFRunLoopActivity activity, void *info) {
  (void)observer;
  (void)activity;
  (void)info;
  flush_report();
}

static IOHIDElementRef finger_of(IOHIDElementRef element) {
  for (IOHIDElementRef p = IOHIDElementGetParent(element); p; p = IOHIDElementGetParent(p)) {
    if (IOHIDElementGetUsagePage(p) == PAGE_DIGITIZER && IOHIDElementGetUsage(p) == USAGE_FINGER) return p;
  }
  return NULL;
}

static void on_value(void *context, IOReturn result, void *sender, IOHIDValueRef value) {
  (void)context;
  (void)sender;
  if (result != kIOReturnSuccess) return;
  uint64_t at = IOHIDValueGetTimeStamp(value);
  if (at != report_time) flush_report();
  report_time = at;

  IOHIDElementRef element = IOHIDValueGetElement(value);
  uint32_t page = IOHIDElementGetUsagePage(element);
  uint32_t usage = IOHIDElementGetUsage(element);
  IOHIDElementRef owner = finger_of(element);
  if (finger && owner != finger) return; /* another finger */

  if (page == PAGE_DESKTOP && (usage == USAGE_X || usage == USAGE_Y)) {
    CFIndex min = IOHIDElementGetLogicalMin(element);
    CFIndex max = IOHIDElementGetLogicalMax(element);
    if (IOHIDElementIsRelative(element) || max <= min) return;
    double v = (double)(IOHIDValueGetIntegerValue(value) - min) / (double)(max - min);
    if (v < 0) v = 0;
    if (v > 1) v = 1;
    if (usage == USAGE_X) pos_x = v;
    else pos_y = v;
    moved = true;
  } else if ((page == PAGE_BUTTON && usage == 1) || (page == PAGE_DIGITIZER && usage == USAGE_TIP)) {
    touching = IOHIDValueGetIntegerValue(value) != 0;
    if (touching) finger = owner;
  }
}

static void on_found(void *context, IOReturn result, void *sender, IOHIDDeviceRef device) {
  (void)context;
  (void)result;
  (void)sender;
  IOReturn r = IOHIDDeviceOpen(device, kIOHIDOptionsTypeSeizeDevice);
  if (r != kIOReturnSuccess) {
    printf("busy 0x%08x\n", (unsigned)r);
    fflush(stdout);
    return;
  }
  IOHIDDeviceRegisterInputValueCallback(device, on_value, NULL);
  IOHIDDeviceScheduleWithRunLoop(device, CFRunLoopGetMain(), kCFRunLoopDefaultMode);
  say("open");
}

static void on_gone(void *context, IOReturn result, void *sender, IOHIDDeviceRef device) {
  (void)context;
  (void)result;
  (void)sender;
  (void)device;
  touching = false;
  flush_report();
  say("gone");
}

static CFDictionaryRef match(CFStringRef key_a, int a, CFStringRef key_b, int b) {
  CFNumberRef na = CFNumberCreate(kCFAllocatorDefault, kCFNumberIntType, &a);
  CFNumberRef nb = CFNumberCreate(kCFAllocatorDefault, kCFNumberIntType, &b);
  const void *keys[] = {key_a, key_b};
  const void *values[] = {na, nb};
  CFDictionaryRef d = CFDictionaryCreate(kCFAllocatorDefault, keys, values, 2, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  CFRelease(na);
  CFRelease(nb);
  return d;
}

static void *stop_with_booth(void *arg) {
  (void)arg;
  char buffer[64];
  while (read(STDIN_FILENO, buffer, sizeof buffer) > 0) {
  }
  exit(0);
}

int main(void) {
  if (IOHIDCheckAccess(kIOHIDRequestTypeListenEvent) != kIOHIDAccessTypeGranted && !IOHIDRequestAccess(kIOHIDRequestTypeListenEvent)) {
    say("access denied");
    return 2;
  }
  pthread_t watcher;
  pthread_create(&watcher, NULL, stop_with_booth, NULL);

  /* The booth's touchscreen (it introduces itself as a mouse), and any screen that introduces itself as a touchscreen. */
  CFDictionaryRef wanted[] = {
      match(CFSTR(kIOHIDVendorIDKey), 0x27C0, CFSTR(kIOHIDProductIDKey), 0x0859),
      match(CFSTR(kIOHIDDeviceUsagePageKey), PAGE_DIGITIZER, CFSTR(kIOHIDDeviceUsageKey), USAGE_TOUCHSCREEN),
  };
  CFArrayRef list = CFArrayCreate(kCFAllocatorDefault, (const void **)wanted, 2, &kCFTypeArrayCallBacks);
  IOHIDManagerRef manager = IOHIDManagerCreate(kCFAllocatorDefault, kIOHIDOptionsTypeNone);
  IOHIDManagerSetDeviceMatchingMultiple(manager, list);
  IOHIDManagerRegisterDeviceMatchingCallback(manager, on_found, NULL);
  IOHIDManagerRegisterDeviceRemovalCallback(manager, on_gone, NULL);
  IOHIDManagerScheduleWithRunLoop(manager, CFRunLoopGetMain(), kCFRunLoopDefaultMode);

  CFRunLoopObserverRef observer = CFRunLoopObserverCreate(kCFAllocatorDefault, kCFRunLoopBeforeWaiting, true, 0, before_waiting, NULL);
  CFRunLoopAddObserver(CFRunLoopGetMain(), observer, kCFRunLoopDefaultMode);
  say("ready");
  CFRunLoopRun();
  return 0;
}
