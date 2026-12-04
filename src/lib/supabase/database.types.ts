// Tipos espejo de supabase/migrations/*.sql. Mantener a mano al cambiar el esquema.
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type AppRole = "customer" | "admin" | "superadmin";
export type OrderStatus = "pending" | "paid" | "preparing" | "shipped" | "delivered" | "cancelled";
export type ProductKind = "sol" | "optico" | "lectura";

type Timestamps = { created_at: string; updated_at: string };

export type ProfileRow = Timestamps & {
  id: string;
  email: string;
  full_name: string | null;
  phone: string | null;
  role: AppRole;
  disabled: boolean;
};

export type FavoriteRow = { user_id: string; product_id: string; created_at: string };

export type ShopSettingsRow = {
  id: number;
  shipping_clp: number;
  free_shipping_min_clp: number;
  whatsapp: string | null;
  announcement: string[];
  updated_at: string;
};

export type CollectionRow = Timestamps & {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  description: string | null;
  image_url: string | null;
  badge: string | null;
  sort: number;
  active: boolean;
  /** 0018: introducción larga de la página de la colección, banner y SEO propios. */
  intro: string | null;
  banner_url: string | null;
  seo_title: string | null;
  seo_description: string | null;
  /** 0023: vínculo y estado de la sincronización con Shopify. */
  shopify_id?: number | null;
  shopify_updated_at?: string | null;
  shopify_synced_at?: string | null;
  shopify_sync?: Json | null;
};
export type CollectionView = CollectionRow & { product_count: number };

export type ProductVariant = { title: string; sku?: string | null; available?: boolean };
/** Opciones que elige el cliente (migración 0010), p. ej. "Aumento": Neutros, +0.50 … +3.00. */
export type ProductOptionValue = { label: string; hint?: string | null; price_delta_clp?: number };
export type ProductOption = { name: string; required?: boolean; help?: string | null; values: ProductOptionValue[] };
/** Opción elegida guardada en order_items.options. */
export type OrderItemOption = { name: string; value: string; price_delta_clp: number };
export type OptionPresetRow = Timestamps & { id: string; slug: string; name: string; options: ProductOption[]; lens_info: string | null };

export type ProductRow = Timestamps & {
  id: string;
  sku: string;
  slug: string;
  name: string;
  model_code: string | null;
  color_label: string | null;
  color_hex: string | null;
  kind: ProductKind;
  description: string | null;
  features: string[];
  price_clp: number;
  compare_price_clp: number | null;
  image_url: string | null;
  gallery_images: string[];
  variants: ProductVariant[];
  options: ProductOption[];
  /** "Características de los Cristales". null = hereda del preset (option_preset_id). */
  lens_info: string | null;
  option_preset_id: string | null;
  stock: number;
  active: boolean;
  featured: boolean;
  tags: string[];
  shopify_id: number | null;
  /** Modelo 3D del probador (migración 0003). Opcional: no va en PRODUCT_COLS. */
  model_3d_url?: string | null;
  /** 0023: sincronización con Shopify (no van en PRODUCT_COLS). */
  shopify_updated_at?: string | null;
  shopify_synced_at?: string | null;
  shopify_sync?: Json | null;
};

export type PromoCodeRow = {
  code: string;
  discount_pct: number;
  min_subtotal_clp: number;
  max_uses: number | null;
  uses: number;
  active: boolean;
  expires_at: string | null;
  created_at: string;
};

/** 0019: promociones automáticas (2x1, % por colección). */
export type PromotionType = "buy_x_get_y" | "percent_collection";
export type PromotionScope = "all" | "collections" | "kinds";
export type PromotionRow = Timestamps & {
  id: string;
  name: string;
  label: string;
  type: PromotionType;
  buy_qty: number;
  free_qty: number;
  percent: number | null;
  active: boolean;
  starts_at: string;
  ends_at: string | null;
  applies_to: PromotionScope;
  collection_ids: string[];
  kinds: ProductKind[];
  combinable_with_codes: boolean;
  priority: number;
};

export type OrderAddress = {
  street: string;
  number: string;
  apartment: string | null;
  comuna: string;
  city: string;
  region: string;
  postal_code: string | null;
};

export type OrderRow = Timestamps & {
  id: string;
  number: number;
  user_id: string | null;
  status: OrderStatus;
  subtotal_clp: number;
  discount_clp: number;
  shipping_clp: number;
  total_clp: number;
  promo_code: string | null;
  address: OrderAddress;
  notes: string | null;
  admin_notes: string | null;
  guest_email: string;
  guest_name: string;
  guest_phone: string;
  guest_token: string;
  checkout_key: string;
  terms_version: string | null;
  payment_method: "mercadopago" | "flow" | null;
  payment_id: string | null;
  payment_url: string | null;
  payment_amount_clp: number | null;
  payment_state: "processing" | null;
  paid_at: string | null;
  tracking: string | null;
  reminder_sent_at: string | null;
  /** 0019: promoción automática aplicada (null si no hubo o ganó el código). */
  promotion_id: string | null;
  promotion_label: string | null;
};
export type OrderView = OrderRow & { item_count: number; units: number };

export type OrderItemRow = {
  id: string;
  order_id: string;
  product_id: string;
  name: string;
  sku: string;
  variant_label: string | null;
  unit_price_clp: number;
  quantity: number;
  image_url: string | null;
  options: OrderItemOption[] | null;
  instructions: string | null;
  /** 0019: unidades de la línea que salieron gratis por la promoción. */
  promo_free_units: number;
};

export type OrderEventRow = {
  id: number;
  order_id: string;
  from_status: OrderStatus | null;
  to_status: OrderStatus;
  actor_id: string | null;
  note: string | null;
  internal: boolean;
  created_at: string;
};

export type MailSettingsRow = {
  id: boolean;
  google_email: string | null;
  /** Cifrado AES-256-GCM. Nunca se lee con el cliente de usuario (sin privilegio de columna). */
  google_refresh_token_enc: string | null;
  connected_at: string | null;
  needs_reconnect: boolean;
  last_error: string | null;
  from_name: string;
  reply_to: string | null;
  notify_emails: string[];
  enabled: Json;
  overrides: Json;
  /** Proveedor de correos al cliente (0024). */
  provider: MailProvider;
  updated_at: string;
};

export type MailProvider = "gmail" | "klaviyo";
export type MailLogStatus = "sending" | "sent" | "failed" | "skipped";
export type MailLogRow = {
  id: number;
  created_at: string;
  template_key: string;
  order_id: string | null;
  to_email: string;
  subject: string;
  status: MailLogStatus;
  provider: "gmail" | "resend" | "klaviyo" | null;
  error: string | null;
  gmail_message_id: string | null;
  idempotency_key: string | null;
};

export type AssistantActionStatus = "pending" | "running" | "confirmed" | "cancelled" | "failed";
/** Propuesta de cambio del asistente (solo service_role). */
export type AdminAssistantActionRow = {
  id: string;
  user_id: string;
  tool: string;
  payload: Json;
  summary: string;
  preview: Json;
  status: AssistantActionStatus;
  result: Json | null;
  expires_at: string;
  created_at: string;
  decided_at: string | null;
};

/** Cambio ejecutado desde el asistente o una acción sensible del panel (lectura: admins). */
export type MetaConnectionRow = {
  id: boolean;
  fb_user_id: string | null;
  fb_user_name: string | null;
  /** Cifrado AES-256-GCM. Nunca se lee con el cliente de usuario (sin privilegio de columna). */
  access_token_enc: string | null;
  token_expires_at: string | null;
  granted_scopes: string[];
  connected_at: string | null;
  connected_by: string | null;
  needs_reconnect: boolean;
  last_error: string | null;
  business_id: string | null;
  business_name: string | null;
  ad_account_id: string | null;
  ad_account_name: string | null;
  ad_account_currency: string | null;
  page_id: string | null;
  page_name: string | null;
  ig_user_id: string | null;
  ig_username: string | null;
  pixel_id: string | null;
  pixel_name: string | null;
  updated_at: string;
};

/** Conexión con Google Merchant Center (fila única). */
export type GoogleConnectionRow = {
  id: boolean;
  email: string | null;
  /** Cifrado AES-256-GCM. Nunca se lee con el cliente de usuario (sin privilegio de columna). */
  refresh_token_enc: string | null;
  granted_scopes: string[];
  connected_at: string | null;
  connected_by: string | null;
  needs_reconnect: boolean;
  last_error: string | null;
  merchant_id: string | null;
  merchant_name: string | null;
  datasource_id: string | null;
  datasource_name: string | null;
  updated_at: string;
};

export type TikTokConnectionRow = {
  id: boolean;
  /** Cifrados AES-256-GCM. Nunca se leen con el cliente de usuario (sin privilegio de columna). */
  ads_token_enc: string | null;
  ads_refresh_token_enc: string | null;
  ads_token_expires_at: string | null;
  ads_scopes: string[];
  advertiser_ids: string[];
  advertiser_id: string | null;
  advertiser_name: string | null;
  advertiser_currency: string | null;
  ads_connected_at: string | null;
  ads_connected_by: string | null;
  ads_needs_reconnect: boolean;
  ads_last_error: string | null;
  account_token_enc: string | null;
  account_refresh_token_enc: string | null;
  account_token_expires_at: string | null;
  account_refresh_expires_at: string | null;
  account_open_id: string | null;
  account_username: string | null;
  account_display_name: string | null;
  account_scopes: string[];
  account_connected_at: string | null;
  account_connected_by: string | null;
  account_needs_reconnect: boolean;
  account_last_error: string | null;
  updated_at: string;
};

export type AdminAuditLogRow = {
  id: number;
  created_at: string;
  user_id: string | null;
  user_email: string;
  source: "asistente" | "panel" | "cron";
  tool: string;
  action_id: string | null;
  summary: string;
  args: Json;
  ok: boolean;
  result: Json;
};

/** Reembolso solicitado a Flow desde /admin/pagos (0009). */
export type OrderRefundStatus = "requested" | "created" | "accepted" | "rejected" | "refunded" | "canceled" | "error";
export type OrderRefundRow = {
  id: string;
  order_id: string;
  method: "flow";
  commerce_order: string;
  amount_clp: number;
  status: OrderRefundStatus;
  flow_token: string | null;
  flow_refund_order: string | null;
  fee_clp: number | null;
  receiver_email: string;
  error: string | null;
  actor_id: string | null;
  actor_email: string;
  created_at: string;
  updated_at: string;
};

export type SearchHit = {
  kind: "product" | "collection";
  id: string;
  slug: string;
  name: string;
  sub: string | null;
  image_url: string | null;
  price_clp: number | null;
  rank: number;
};

/* ---------- CMS "Contenido del sitio" (0008) ---------- */
/** Singleton: marca, contacto, redes, políticas y SEO (cada grupo se valida con Zod en src/features/cms/schemas.ts). */
export type SiteSettingsRow = {
  id: number;
  brand: Json;
  contact: Json;
  socials: Json;
  policies: Json;
  seo: Json;
  /** IDs públicos de medición y verificación (0011, src/features/channels/schemas.ts). */
  tracking: Json;
  updated_at: string;
  updated_by: string | null;
  /** 0013: sube en cada publicación (aviso de conflicto entre admins). */
  publish_version: number;
  published_at: string | null;
  published_by: string | null;
};
/** Sección de una página. `data` = publicado, `draft` = borrador (solo admin). */
export type SiteSectionRow = {
  id: string;
  page: string;
  type: string;
  position: number;
  visible: boolean;
  starts_at: string | null;
  ends_at: string | null;
  data: Json;
  draft: Json | null;
  /** 0013: visibilidad, orden y eliminación en borrador (null/false = igual a lo publicado). */
  draft_visible: boolean | null;
  draft_position: number | null;
  draft_deleted: boolean;
  /** null = sección nueva, nunca publicada. */
  published_at: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
};
export type SiteSectionLive = Pick<SiteSectionRow, "id" | "page" | "type" | "position" | "data" | "updated_at">;
export type SiteMenuRow = { key: string; title: string; items: Json; draft: Json | null; updated_at: string; updated_by: string | null };
export type SiteMenuLive = Pick<SiteMenuRow, "key" | "title" | "items" | "updated_at">;
export type SiteFaqRow = {
  id: string;
  question: string;
  answer: string;
  placements: string[];
  position: number;
  visible: boolean;
  /** 0017: borrador {question, answer, placements, visible}, orden y eliminación (solo admin). */
  draft: Json | null;
  draft_position: number | null;
  draft_deleted: boolean;
  /** null = pregunta nueva, oculta hasta publicar. */
  published_at: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
};
/** 0017: borradores de ajustes globales ('settings' por grupo, 'announcement' = { lines }). Solo admin. */
export type SiteDraftRow = { key: "settings" | "announcement"; data: Json; updated_at: string; updated_by: string | null };
export type SiteFaqLive = Pick<SiteFaqRow, "id" | "question" | "answer" | "placements" | "position">;
export type SiteRevisionRow = { id: number; entity: "section" | "menu" | "faq" | "settings"; entity_id: string; data: Json; note: string; created_by: string | null; created_at: string };

/** Origen del pedido e identificadores para las APIs de conversiones (0011). Solo admin; escribe el servidor. */
export type OrderAttributionRow = {
  order_id: string;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  referrer: string | null;
  landing_path: string | null;
  first_seen_at: string | null;
  fbp: string | null;
  fbc: string | null;
  ttclid: string | null;
  ttp: string | null;
  gclid: string | null;
  client_ip: string | null;
  user_agent: string | null;
  created_at: string;
};

/** Nota interna del equipo sobre un cliente, por correo en minúsculas (0020). Solo admin. */
export type CustomerNoteRow = { email: string; note: string; updated_at: string; updated_by: string | null };

/** 0021: contenido social (reels/posts/anuncios) anclado a productos. */
export type SocialSource = "instagram" | "facebook" | "meta_ad" | "tiktok" | "manual";
export type SocialMediaType = "image" | "video" | "carousel";
export type SocialMetrics = Partial<Record<"views" | "plays" | "reach" | "likes" | "comments" | "shares" | "saves" | "ad_spend" | "ad_purchases" | "roas", number>>;
export type SocialPostRow = Timestamps & {
  id: string;
  source: SocialSource;
  external_id: string | null;
  media_type: SocialMediaType;
  permalink: string | null;
  caption: string;
  posted_at: string | null;
  video_path: string | null;
  poster_path: string | null;
  image_paths: string[];
  metrics: SocialMetrics;
  metrics_updated_at: string | null;
  featured: boolean;
  badge_text: string;
  visible: boolean;
  position: number;
  /** Solo service role (privilegios por columna). */
  clicks: number;
  add_to_cart: number;
  suggested_product_ids: string[];
  sync_note: string | null;
  updated_by: string | null;
};
export type SocialPostProductRow = { post_id: string; product_id: string; position: number; is_primary: boolean };

/** 0022: calendario de publicaciones (Marketing → Calendario). */
export type ScheduledChannel = "instagram" | "facebook" | "tiktok";
export type ScheduledKind = "feed" | "carousel" | "reel" | "story";
export type ScheduledStatus = "draft" | "scheduled" | "publishing" | "published" | "failed" | "canceled";
export type ScheduledMedia = { path: string; type: "image" | "video"; width: number; height: number; duration?: number; codec?: string };
export type ScheduledPostRow = Timestamps & {
  id: string;
  channel: ScheduledChannel;
  kind: ScheduledKind;
  media: ScheduledMedia[];
  thumb_path: string | null;
  caption: string;
  hashtags: string;
  product_ids: string[];
  scheduled_at: string | null;
  timezone: string;
  status: ScheduledStatus;
  attempts: number;
  next_attempt_at: string | null;
  claimed_at: string | null;
  container_id: string | null;
  publish_requested_at: string | null;
  last_error: string | null;
  published_media_id: string | null;
  published_at: string | null;
  permalink: string | null;
  create_social_post: boolean;
  social_post_id: string | null;
  created_by: string | null;
  updated_by: string | null;
};

/** 0023: ejecución de la sincronización con Shopify. */
export type SyncRunStatus = "running" | "ok" | "partial" | "error" | "skipped";
export type SyncRunRow = {
  id: string;
  source: "shopify";
  trigger: "manual" | "cron";
  status: SyncRunStatus;
  dry_run: boolean;
  started_at: string;
  finished_at: string | null;
  stats: Json;
  changes: Json;
  conflicts: Json;
  backup: Json;
  message: string | null;
  created_by: string | null;
};
export type SyncStateRow = { key: string; value: Json; updated_at: string };

type Tbl<R, I = Partial<R>, U = Partial<R>> = { Row: R; Insert: I; Update: U; Relationships: [] };

export type Database = {
  public: {
    Tables: {
      profiles: Tbl<ProfileRow>;
      shop_settings: Tbl<ShopSettingsRow>;
      collections: Tbl<CollectionRow>;
      products: Tbl<ProductRow>;
      option_presets: Tbl<OptionPresetRow, Pick<OptionPresetRow, "slug" | "name"> & Partial<OptionPresetRow>>;
      product_collections: Tbl<{ product_id: string; collection_id: string; position: number | null }>;
      promo_codes: Tbl<PromoCodeRow>;
      promotions: Tbl<PromotionRow, Pick<PromotionRow, "name" | "label" | "type"> & Partial<PromotionRow>>;
      orders: Tbl<OrderRow>;
      order_items: Tbl<OrderItemRow>;
      order_events: Tbl<OrderEventRow>;
      order_attribution: Tbl<OrderAttributionRow, Pick<OrderAttributionRow, "order_id"> & Partial<OrderAttributionRow>>;
      order_refunds: Tbl<OrderRefundRow, Pick<OrderRefundRow, "order_id" | "commerce_order" | "amount_clp" | "receiver_email"> & Partial<OrderRefundRow>>;
      mail_settings: Tbl<MailSettingsRow>;
      mail_log: Tbl<MailLogRow>;
      meta_connection: Tbl<MetaConnectionRow>;
      tiktok_connection: Tbl<TikTokConnectionRow>;
      google_connection: Tbl<GoogleConnectionRow>;
      favorites: Tbl<FavoriteRow, { user_id: string; product_id: string; created_at?: string }>;
      rate_limits: Tbl<{ bucket: string; hits: number; window_start: string }>;
      admin_assistant_actions: Tbl<AdminAssistantActionRow, Pick<AdminAssistantActionRow, "user_id" | "tool" | "payload" | "summary" | "preview" | "expires_at"> & Partial<AdminAssistantActionRow>>;
      admin_audit_log: Tbl<AdminAuditLogRow, Pick<AdminAuditLogRow, "tool" | "ok"> & Partial<Omit<AdminAuditLogRow, "id">>>;
      site_settings: Tbl<SiteSettingsRow>;
      site_sections: Tbl<SiteSectionRow, Pick<SiteSectionRow, "type"> & Partial<SiteSectionRow>>;
      site_menus: Tbl<SiteMenuRow>;
      site_faqs: Tbl<SiteFaqRow, Pick<SiteFaqRow, "question" | "answer"> & Partial<SiteFaqRow>>;
      site_drafts: Tbl<SiteDraftRow, Pick<SiteDraftRow, "key" | "data"> & Partial<SiteDraftRow>>;
      social_posts: Tbl<SocialPostRow>;
      scheduled_posts: Tbl<ScheduledPostRow>;
      social_post_products: Tbl<SocialPostProductRow, Pick<SocialPostProductRow, "post_id" | "product_id"> & Partial<SocialPostProductRow>>;
      customer_notes: Tbl<CustomerNoteRow, Pick<CustomerNoteRow, "email"> & Partial<CustomerNoteRow>>;
      site_revisions: Tbl<SiteRevisionRow, Pick<SiteRevisionRow, "entity" | "entity_id" | "data"> & Partial<Omit<SiteRevisionRow, "id">>>;
      sync_runs: Tbl<SyncRunRow, Pick<SyncRunRow, "trigger"> & Partial<SyncRunRow>>;
      sync_state: Tbl<SyncStateRow, Pick<SyncStateRow, "key"> & Partial<SyncStateRow>>;
    };
    Views: {
      collections_view: { Row: CollectionView; Relationships: [] };
      orders_view: { Row: OrderView; Relationships: [] };
      site_sections_live: { Row: SiteSectionLive; Relationships: [] };
      site_menus_live: { Row: SiteMenuLive; Relationships: [] };
      site_faqs_live: { Row: SiteFaqLive; Relationships: [] };
    };
    Functions: {
      is_admin: { Args: Record<string, never>; Returns: boolean };
      is_superadmin: { Args: Record<string, never>; Returns: boolean };
      set_product_collections: { Args: { p_product: string; p_collections: string[] }; Returns: undefined };
      promo_pct: { Args: { p_code: string; p_subtotal: number }; Returns: number };
      compute_promotion: {
        Args: { p_lines: Json; p_at?: string };
        Returns: { promotion_id: string | null; label: string | null; combinable: boolean | null; discount_clp: number; free_units: number[] }[];
      };
      rate_allow: { Args: { p_key: string; p_max?: number; p_window_min?: number; p_max_day?: number }; Returns: boolean };
      rate_limits_cleanup: { Args: Record<string, never>; Returns: undefined };
      claim_scheduled_posts: { Args: { p_limit?: number; p_stale_minutes?: number; p_only?: string | null }; Returns: ScheduledPostRow[] };
      social_post_track: { Args: { p_post: string; p_kind: "click" | "add_to_cart" }; Returns: undefined };
      create_guest_order: {
        Args: { p_items: Json; p_contact: Json; p_address: Json; p_request_id: string; p_terms_version: string; p_notes?: string | null; p_promo_code?: string | null; p_user_id?: string | null };
        Returns: { new_order_id: string; access_token: string }[];
      };
      cancel_guest_order: { Args: { p_order: string; p_token: string }; Returns: boolean };
      expire_pending_orders: { Args: { p_hours?: number }; Returns: string[] };
      search_catalog: { Args: { p_q: string; p_limit?: number }; Returns: SearchHit[] };
    };
    Enums: { app_role: AppRole; order_status: OrderStatus; product_kind: ProductKind; promotion_type: PromotionType; promotion_scope: PromotionScope };
    CompositeTypes: Record<string, never>;
  };
};
