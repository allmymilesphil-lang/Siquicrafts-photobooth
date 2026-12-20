/** Template choices without zod, so the customer web app can use them without bundling the validators. */
export const TEMPLATE_FONTS = ['Plus Jakarta Sans Variable', 'Fraunces Variable', 'Dancing Script Variable', 'Bebas Neue'] as const;
export type TemplateFont = (typeof TEMPLATE_FONTS)[number];

/** Built-in background patterns (drawn by the renderer, no image files). Used by guests' own designs. */
export const BACKGROUND_PATTERNS = ['fade', 'dots', 'stripes', 'checks', 'waves'] as const;
export type BackgroundPattern = (typeof BACKGROUND_PATTERNS)[number];
