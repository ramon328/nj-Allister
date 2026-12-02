/** Tags de caché del CMS: las queries los asignan y las acciones los invalidan al publicar. */
export const CMS_TAGS = {
  settings: "cms:settings",
  sections: "cms:sections",
  menus: "cms:menus",
  faqs: "cms:faqs",
} as const;
export type CmsTag = (typeof CMS_TAGS)[keyof typeof CMS_TAGS];
