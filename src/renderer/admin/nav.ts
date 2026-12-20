import type { IconName } from '../design-system/Icon';

export interface NavItem {
  path: string;
  label: string;
  icon: IconName;
  /** Roadmap phase in which this section becomes functional. Phase 1 items are live now. */
  phase: number;
  summary: string;
  planned?: string[];
}

export const NAV: NavItem[] = [
  { path: '/overview', label: 'Overview', icon: 'overview', phase: 1, summary: 'Live status of the booth' },
  { path: '/launch', label: 'Launch Photo Booth', icon: 'launch', phase: 1, summary: 'Open the customer screen' },
  { path: '/events', label: 'Events', icon: 'events', phase: 1, summary: 'Weddings, birthdays and private events' },
  {
    path: '/templates',
    label: 'Template Library',
    icon: 'library',
    phase: 2,
    summary: 'Import artwork and organize template collections.',
    planned: [
      'Import transparent PNG overlays, PNG/JPEG backgrounds and template configuration files',
      'Collections: Paliton Beach, Salagdoong Beach, Cambugahay Falls, Mystic Siquijor, plus unlimited new ones',
      'Enable, disable, archive, version and assign templates to events',
      'Only administrator-approved print sizes are offered to customers'
    ]
  },
  {
    path: '/template-editor',
    label: 'Template Editor',
    icon: 'editor',
    phase: 2,
    summary: 'Visual editor for layouts and photo placeholders.',
    planned: [
      'Canvas in real print dimensions with DPI, safe area and bleed',
      'Photo placeholders with position, size, rotation, masking, crop and capture order',
      'Layers, text, fonts, logos, guides, zoom, undo and redo',
      'Per-template customer permissions (locked, editable, approved presets)'
    ]
  },
  {
    path: '/sessions',
    label: 'Sessions',
    icon: 'sessions',
    phase: 3,
    summary: 'Every photo session with its event, template and status.',
    planned: ['Browse and filter sessions by event and date', 'Reprint, regenerate delivery links and retry uploads', 'Delete according to retention settings']
  },
  {
    path: '/gallery',
    label: 'Photo Gallery',
    icon: 'gallery',
    phase: 3,
    summary: 'Original photos and finished artwork.',
    planned: ['Originals stored separately from designed artwork', 'Print-ready, sharing and thumbnail versions', 'Download and preview']
  },
  {
    path: '/products',
    label: 'Products and Packages',
    icon: 'products',
    phase: 4,
    summary: 'Photo strips, prints, postcards, magnets and badges.',
    planned: ['Product name, photo, size, templates, price in PHP, copies', 'Only active and available products shown to customers', 'Badge and magnet layouts stay disabled until you configure them']
  },
  {
    path: '/print',
    label: 'Print Manager',
    icon: 'print',
    phase: 4,
    summary: 'Printers, paper sizes and the print queue.',
    planned: ['Queue with pending, processing, completed, failed and cancelled', 'Retry and duplicate-print protection', 'Only confirmed printer capabilities are offered']
  },
  {
    path: '/delivery',
    label: 'QR and Photo Delivery',
    icon: 'qr',
    phase: 4,
    summary: 'Photo Collection QR codes and Session Passes.',
    planned: ['Opaque, expiring QR tokens (no personal data inside codes)', 'Mobile-friendly download page for walk-in customers', 'Session Pass scanning for the future customer app (Phase 5)']
  },
  {
    path: '/customers',
    label: 'Customer Management',
    icon: 'customers',
    phase: 5,
    summary: 'Customer accounts from the future SiquiCrafts app.',
    planned: ['Link sessions to customer accounts', 'Photo deletion requests and consent records', 'Minimal personal data by design']
  },
  {
    path: '/devices',
    label: 'Devices',
    icon: 'devices',
    phase: 3,
    summary: 'Cameras, printers and booth computers.',
    planned: ['Webcam and simulated camera first', 'DSLR/mirrorless only through tested manufacturer SDKs', 'Connection monitoring and recovery']
  },
  { path: '/settings', label: 'Settings', icon: 'settings', phase: 1, summary: 'Branding, booth, kiosk and access' }
];
