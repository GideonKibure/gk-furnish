import { UPLOAD_CACHE_SECONDS } from "@/lib/image-size";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/integrations/supabase/admin-auth";
import { isMissingSchema } from "@/lib/db-compat";
import { TZ_REGIONS } from "@/lib/delivery";
import {
  BUILTIN_PREFIX,
  DEFAULT_GALLERY,
  GALLERY_GROUPS,
  GALLERY_SLOT,
  parseGallery,
  REMOVED_IMAGE,
  serializeGallery,
  SITE_IMAGE_FOLDER,
  SITE_IMAGES_PAGE,
  siteImageStoragePath,
  type GalleryItem,
} from "@/lib/site-images";

type SupabaseAdmin = Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"];

export const getAdminSiteSettings = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async () => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.from("site_settings").select("*").eq("id", 1).maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  });

const SettingsInput = z.object({
  phone_display: z.string().trim().max(40).optional().or(z.literal("")),
  phone_dial: z.string().trim().max(40).optional().or(z.literal("")),
  whatsapp_number: z.string().trim().max(40).optional().or(z.literal("")),
  email: z.string().trim().max(200).optional().or(z.literal("")),
  location: z.string().trim().max(200).optional().or(z.literal("")),
  tagline: z.string().trim().max(300).optional().or(z.literal("")),
  instagram_url: z.string().trim().max(500).optional().or(z.literal("")),
  facebook_url: z.string().trim().max(500).optional().or(z.literal("")),
  tiktok_url: z.string().trim().max(500).optional().or(z.literal("")),
  /** Where customers collect orders (migration 0007). */
  collection_address: z.string().trim().max(300).optional(),
  mpesa_lipa_number: z.string().trim().max(40).optional(),
  mpesa_lipa_name: z.string().trim().max(120).optional(),
  nmb_account_number: z.string().trim().max(40).optional(),
  nmb_account_name: z.string().trim().max(120).optional(),
  airtel_number: z.string().trim().max(40).optional(),
  airtel_name: z.string().trim().max(120).optional(),
  mpesa_enabled: z.boolean().optional(),
  airtel_enabled: z.boolean().optional(),
  nmb_enabled: z.boolean().optional(),
  order_completion_hours: z.number().int().min(1).max(720).optional(),
  warranty_months_structure: z.number().int().min(0).max(120).nullable().optional(),
  warranty_months_finish: z.number().int().min(0).max(120).nullable().optional(),
  inspection_window_hours: z.number().int().min(1).max(720).nullable().optional(),
  refund_processing_days: z.number().int().min(0).max(365).nullable().optional(),
  ready_made_return_window_hours: z.number().int().min(0).max(2160).nullable().optional(),
  unpaid_expiry_days: z.number().int().min(0).max(90).nullable().optional(),
  quote_unpaid_expiry_days: z.number().int().min(0).max(90).nullable().optional(),
  reminders_enabled: z.boolean().optional(),
  policy_version: z.string().trim().max(40).optional().or(z.literal("")),
  delivery_zones: z
    .array(
      z.object({
        region: z.enum(TZ_REGIONS),
        fee_tzs: z.number().int().positive().max(10_000_000).nullable(),
      }),
    )
    .max(40)
    .optional(),
});

export const updateAdminSiteSettings = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d) => SettingsInput.parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const base = {
      id: 1,
      phone_display: data.phone_display || null,
      phone_dial: data.phone_dial || null,
      whatsapp_number: data.whatsapp_number || null,
      email: data.email || null,
      location: data.location || null,
      tagline: data.tagline || null,
      instagram_url: data.instagram_url || null,
      facebook_url: data.facebook_url || null,
      tiktok_url: data.tiktok_url || null,
      updated_at: new Date().toISOString(),
    };
    const extras = {
      ...(data.collection_address === undefined ? {} : { collection_address: data.collection_address || null }),
      ...(data.mpesa_lipa_number === undefined ? {} : { mpesa_lipa_number: data.mpesa_lipa_number || null }),
      ...(data.mpesa_lipa_name === undefined ? {} : { mpesa_lipa_name: data.mpesa_lipa_name || null }),
      ...(data.nmb_account_number === undefined ? {} : { nmb_account_number: data.nmb_account_number || null }),
      ...(data.nmb_account_name === undefined ? {} : { nmb_account_name: data.nmb_account_name || null }),
      ...(data.airtel_number === undefined ? {} : { airtel_number: data.airtel_number || null }),
      ...(data.airtel_name === undefined ? {} : { airtel_name: data.airtel_name || null }),
    };
    const toggles = {
      ...(data.mpesa_enabled === undefined ? {} : { mpesa_enabled: data.mpesa_enabled }),
      ...(data.airtel_enabled === undefined ? {} : { airtel_enabled: data.airtel_enabled }),
      ...(data.nmb_enabled === undefined ? {} : { nmb_enabled: data.nmb_enabled }),
    };
    const completion = data.order_completion_hours === undefined ? {} : { order_completion_hours: data.order_completion_hours };
    const policy = {
      ...(data.warranty_months_structure === undefined ? {} : { warranty_months_structure: data.warranty_months_structure }),
      ...(data.warranty_months_finish === undefined ? {} : { warranty_months_finish: data.warranty_months_finish }),
      ...(data.inspection_window_hours === undefined ? {} : { inspection_window_hours: data.inspection_window_hours }),
      ...(data.refund_processing_days === undefined ? {} : { refund_processing_days: data.refund_processing_days }),
      ...(data.ready_made_return_window_hours === undefined ? {} : { ready_made_return_window_hours: data.ready_made_return_window_hours }),
      ...(data.unpaid_expiry_days === undefined ? {} : { unpaid_expiry_days: data.unpaid_expiry_days }),
      ...(data.policy_version === undefined ? {} : { policy_version: data.policy_version || null }),
    };
    const write = (body: typeof base & Partial<typeof extras> & Partial<typeof toggles> & Partial<typeof completion> & Partial<typeof policy>) =>
      supabaseAdmin.from("site_settings").upsert(body).select("*").single();
    const reminders = {
      ...(data.quote_unpaid_expiry_days === undefined ? {} : { quote_unpaid_expiry_days: data.quote_unpaid_expiry_days }),
      ...(data.reminders_enabled === undefined ? {} : { reminders_enabled: data.reminders_enabled }),
    };
    const zones = data.delivery_zones === undefined ? {} : { delivery_zones: data.delivery_zones };
    let result = await write({ ...base, ...extras, ...toggles, ...completion, ...policy, ...reminders, ...zones });
    if (result.error && isMissingSchema(result.error) && (result.error.message ?? "").includes("delivery_zones")) {
      result = await write({ ...base, ...extras, ...toggles, ...completion, ...policy, ...reminders });
    }
    if (result.error && isMissingSchema(result.error) && /reminders_enabled|quote_unpaid_expiry_days/.test(result.error.message ?? "")) {
      result = await write({ ...base, ...extras, ...toggles, ...completion, ...policy });
    }
    if (result.error && isMissingSchema(result.error) && /warranty_months_structure|policy_version|inspection_window_hours/.test(result.error.message ?? "")) {
      result = await write({ ...base, ...extras, ...toggles, ...completion });
    }
    if (result.error && isMissingSchema(result.error) && (result.error.message ?? "").includes("order_completion_hours")) {
      result = await write({ ...base, ...extras, ...toggles });
    }
    if (result.error && isMissingSchema(result.error)) {
      const withoutToggles = await write({ ...base, ...extras });
      result = withoutToggles.error && isMissingSchema(withoutToggles.error) ? await write(base) : withoutToggles;
    }
    if (result.error || !result.data) throw new Error(result.error?.message ?? "Save failed");
    return result.data;
  });

export const updateAdvanceTiers = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d) =>
    z
      .object({
        advance_standard_percent: z.number().int().min(10).max(100),
        advance_custom_percent: z.number().int().min(10).max(100),
        advance_large_percent: z.number().int().min(10).max(100),
        advance_expensive_from: z.number().min(0).max(1_000_000_000),
        advance_large_from: z.number().min(0).max(1_000_000_000),
        advance_large_items: z.number().int().min(1).max(10_000),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin
      .from("site_settings")
      .upsert({ id: 1, ...data, updated_at: new Date().toISOString() })
      .select("*")
      .single();
    if (error || !row) throw new Error(error?.message ?? "Save failed");
    return row;
  });

export const listAdminPageSections = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async () => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("page_sections")
      .select("*")
      .order("page_key")
      .order("section_key");
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const upsertAdminPageSection = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d) =>
    z
      .object({
        id: z.string().uuid().optional(),
        page_key: z.string().trim().min(1).max(60),
        section_key: z.string().trim().min(1).max(60),
        content_en: z.string().max(8000),
        content_sw: z.string().max(8000).optional().or(z.literal("")),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const payload = {
      page_key: data.page_key,
      section_key: data.section_key,
      content_en: data.content_en,
      content_sw: data.content_sw || "",
      updated_at: new Date().toISOString(),
    };
    if (data.id) {
      const { data: row, error } = await supabaseAdmin
        .from("page_sections")
        .update(payload)
        .eq("id", data.id)
        .select("*")
        .single();
      if (error || !row) throw new Error(error?.message ?? "Update failed");
      return row;
    }
    const { data: row, error } = await supabaseAdmin
      .from("page_sections")
      .upsert(payload, { onConflict: "page_key,section_key" })
      .select("*")
      .single();
    if (error || !row) throw new Error(error?.message ?? "Save failed");
    return row;
  });

const SiteImageFile = z.object({
  name: z.string().max(200),
  type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  base64: z.string().min(1).max(7_000_000),
  /** The same photo without the logo, kept in storage but never shown on the site. */
  clean_base64: z.string().min(1).max(7_000_000).optional(),
});

/** Where the logo-free copy of a stored site image lives. */
function cleanCopyPath(path: string) {
  return path.replace(/\.[a-z0-9]+$/i, "-clean.webp");
}

async function uploadSiteFile(supabaseAdmin: SupabaseAdmin, file: z.infer<typeof SiteImageFile>) {
  const ext = file.type.split("/")[1];
  const path = `${SITE_IMAGE_FOLDER}/${crypto.randomUUID()}.${ext}`;
  const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
  const { error } = await supabaseAdmin.storage
    .from("product-images")
    .upload(path, bytes, { contentType: file.type, upsert: true, cacheControl: UPLOAD_CACHE_SECONDS });
  if (error) throw new Error(`Image upload failed: ${error.message}`);
  if (file.clean_base64) {
    const clean = Uint8Array.from(atob(file.clean_base64), (c) => c.charCodeAt(0));
    await supabaseAdmin.storage
      .from("product-images")
      .upload(cleanCopyPath(path), clean, { contentType: "image/webp", upsert: true, cacheControl: UPLOAD_CACHE_SECONDS });
  }
  return supabaseAdmin.storage.from("product-images").getPublicUrl(path).data.publicUrl;
}

async function removeSiteFiles(supabaseAdmin: SupabaseAdmin, urls: (string | null | undefined)[]) {
  const paths = urls.map(siteImageStoragePath).filter((p): p is string => Boolean(p));
  paths.push(...paths.map(cleanCopyPath));
  if (paths.length) await supabaseAdmin.storage.from("product-images").remove(paths);
}

async function readSiteImageRow(supabaseAdmin: SupabaseAdmin, slot: string) {
  const { data, error } = await supabaseAdmin
    .from("page_sections")
    .select("content_en")
    .eq("page_key", SITE_IMAGES_PAGE)
    .eq("section_key", slot)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.content_en?.trim() || null;
}

async function writeSiteImageRow(supabaseAdmin: SupabaseAdmin, slot: string, value: string) {
  const { error } = await supabaseAdmin.from("page_sections").upsert(
    {
      page_key: SITE_IMAGES_PAGE,
      section_key: slot,
      content_en: value,
      content_sw: "",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "page_key,section_key" },
  );
  if (error) throw new Error(error.message);
}

export const setAdminSiteImage = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d) =>
    z
      .object({
        slot: z
          .string()
          .regex(/^[a-z0-9][a-z0-9._-]{0,79}$/)
          .refine((s) => s !== GALLERY_SLOT, "Use the gallery editor for gallery photos"),
        action: z.enum(["upload", "remove", "reset"]),
        file: SiteImageFile.optional(),
      })
      .refine((d) => d.action !== "upload" || d.file, { message: "Choose an image to upload", path: ["file"] })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const previous = await readSiteImageRow(supabaseAdmin, data.slot);

    if (data.action === "reset") {
      const { error } = await supabaseAdmin
        .from("page_sections")
        .delete()
        .eq("page_key", SITE_IMAGES_PAGE)
        .eq("section_key", data.slot);
      if (error) throw new Error(error.message);
      await removeSiteFiles(supabaseAdmin, [previous]);
      return { slot: data.slot, value: null };
    }

    const value = data.action === "upload" && data.file ? await uploadSiteFile(supabaseAdmin, data.file) : REMOVED_IMAGE;
    await writeSiteImageRow(supabaseAdmin, data.slot, value);
    if (previous && previous !== value) await removeSiteFiles(supabaseAdmin, [previous]);
    return { slot: data.slot, value };
  });

const GalleryItemInput = z.object({
  id: z.string().trim().min(1).max(80),
  src: z.string().trim().max(800).optional().or(z.literal("")),
  group: z.enum(GALLERY_GROUPS),
  caption: z.string().trim().max(200),
  caption_sw: z.string().trim().max(200).optional().or(z.literal("")),
  file: SiteImageFile.optional(),
});

export const saveAdminGallery = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d) =>
    z
      .object({
        reset: z.boolean().optional(),
        items: z.array(GalleryItemInput).max(60),
      })
      .refine((d) => d.items.filter((i) => i.file).length <= 1, "Upload one photo at a time")
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const previous = parseGallery(await readSiteImageRow(supabaseAdmin, GALLERY_SLOT)) ?? DEFAULT_GALLERY;

    if (data.reset) {
      const { error } = await supabaseAdmin
        .from("page_sections")
        .delete()
        .eq("page_key", SITE_IMAGES_PAGE)
        .eq("section_key", GALLERY_SLOT);
      if (error) throw new Error(error.message);
      await removeSiteFiles(supabaseAdmin, previous.map((i) => i.src));
      return DEFAULT_GALLERY;
    }

    const next: GalleryItem[] = [];
    for (const item of data.items) {
      const src = item.file ? await uploadSiteFile(supabaseAdmin, item.file) : item.src?.trim() || "";
      if (!src.startsWith(BUILTIN_PREFIX) && !siteImageStoragePath(src)) {
        throw new Error("Each gallery photo needs an uploaded image");
      }
      next.push({ id: item.id, src, group: item.group, caption: item.caption, caption_sw: item.caption_sw || "" });
    }

    await writeSiteImageRow(supabaseAdmin, GALLERY_SLOT, serializeGallery(next));
    const kept = new Set(next.map((i) => i.src));
    await removeSiteFiles(
      supabaseAdmin,
      previous.map((i) => i.src).filter((src) => !kept.has(src)),
    );
    return next;
  });

export const listAdminOfferPopups = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async () => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("offer_popups")
      .select("*")
      .order("updated_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

const PopupInput = z.object({
  id: z.string().uuid().optional(),
  message_en: z.string().trim().min(1).max(500),
  message_sw: z.string().trim().max(500).optional().or(z.literal("")),
  delay_seconds: z.number().int().min(0).max(600),
  duration_seconds: z.number().int().min(1).max(600),
  is_active: z.boolean(),
});

export const upsertAdminOfferPopup = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d) => PopupInput.parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (data.is_active) {
      await supabaseAdmin.from("offer_popups").update({ is_active: false }).neq("id", data.id ?? "00000000-0000-0000-0000-000000000000");
    }
    const payload = {
      message_en: data.message_en,
      message_sw: data.message_sw || null,
      delay_seconds: data.delay_seconds,
      duration_seconds: data.duration_seconds,
      is_active: data.is_active,
      updated_at: new Date().toISOString(),
    };
    if (data.id) {
      const { data: row, error } = await supabaseAdmin
        .from("offer_popups")
        .update(payload)
        .eq("id", data.id)
        .select("*")
        .single();
      if (error || !row) throw new Error(error?.message ?? "Update failed");
      return row;
    }
    const { data: row, error } = await supabaseAdmin.from("offer_popups").insert(payload).select("*").single();
    if (error || !row) throw new Error(error?.message ?? "Create failed");
    return row;
  });

export const deleteAdminOfferPopup = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("offer_popups").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
