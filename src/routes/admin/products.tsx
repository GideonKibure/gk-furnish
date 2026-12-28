import { uploadProductPhoto } from "@/lib/product-photo-upload";
import { UPLOAD_CACHE_SECONDS } from "@/lib/image-size";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Archive, ArchiveRestore, Copy, Download, ImagePlus, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { toast } from "sonner";
import {
  AdminCard,
  AdminEmpty,
  AdminLoading,
  AdminNotice,
  AdminPageHeader,
  DataTable,
  SearchInput,
  StatusPill,
  StatusTabs,
  btn,
  type Column,
} from "@/components/admin/admin-ui";
import { HexSwatch } from "@/components/site/SelectChoices";
import { formatPrice, formatPriceSpan } from "@/config/site";
import {
  deleteAdminProduct,
  listAdminCategories,
  listAdminProducts,
  setAdminProductStatus,
  signProductPhotoUpload,
  signProductVideoUpload,
  updateProductStock,
  upsertAdminProduct,
} from "@/lib/admin.functions";
import { freeDeliveryPlaces, TZ_REGIONS } from "@/lib/delivery";
import { asksForPrice } from "@/lib/product-display";
import { humanize, productStatusTone } from "@/lib/ops/status";
import { supabase } from "@/integrations/supabase/client";
import { QuickAddProduct } from "@/components/admin/QuickAddProduct";
import { imageFor } from "@/data/images";
import { downloadToDevice, photoFileName } from "@/lib/download-file";
import {
  encodeOptionPrices,
  joinLocalizedOptions,
  normalizeHex,
  optionPriceKey,
  optionPriceRows,
  parseCatalogColor,
  parseLocalizedOptions,
  parseOptionPrices,
  publicFeatures,
  serializeCatalogColor,
  type CatalogColor,
  type LocalizedOption,
  type OptionPrice,
} from "@/lib/order-options";
import { PRODUCT_ANGLE_SLOTS, productGalleryItems, productImageSrc, productVideoSrc, sortedProductImages } from "@/lib/product-image";

function optionalCm(value: FormDataEntryValue | null) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 10) / 10;
}

function optionalDays(value: FormDataEntryValue | null) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const n = Math.round(Number(raw));
  if (!Number.isInteger(n) || n < 1 || n > 365) return null;
  return n;
}

function freeDeliveryInput(fd: FormData) {
  const country = fd.get("free_delivery_country") === "on";
  const regions = country ? [] : TZ_REGIONS.filter((region) => fd.getAll("free_delivery_regions").includes(region));
  return {
    free_delivery_country: country,
    free_delivery_regions: regions,
    free_delivery_region: regions[0] ?? null,
    free_delivery: country || regions.length > 0,
  };
}

function freeDeliveryPill(product: Parameters<typeof freeDeliveryPlaces>[0]) {
  const places = freeDeliveryPlaces(product);
  if (places.country) return <StatusPill tone="info">Free in Tanzania</StatusPill>;
  if (!places.regions.length) return product.free_delivery ? <StatusPill tone="info">Free delivery</StatusPill> : null;
  const label = places.regions.length > 2 ? `${places.regions.slice(0, 2).join(", ")} +${places.regions.length - 2}` : places.regions.join(", ");
  return <StatusPill tone="info">Free in {label}</StatusPill>;
}

function FreeDeliveryFields({ product }: { product: Parameters<typeof freeDeliveryPlaces>[0] | null | undefined }) {
  const places = freeDeliveryPlaces(product ?? {});
  const [country, setCountry] = useState(places.country);
  return (
    <div className="md:col-span-2">
      <p className="field-label">Free delivery</p>
      <label className="mt-1 flex items-center gap-2 text-sm font-semibold text-navy">
        <input
          type="checkbox"
          name="free_delivery_country"
          checked={country}
          onChange={(event) => setCountry(event.target.checked)}
          className="h-4 w-4 accent-[#14213D]"
        />
        All of Tanzania
      </label>
      <div className={`mt-2 grid max-h-48 grid-cols-2 gap-2 overflow-y-auto rounded-lg border border-[#E5E5E5] bg-white p-3 sm:grid-cols-3 ${country ? "pointer-events-none opacity-50" : ""}`}>
        {TZ_REGIONS.map((region) => (
          <label key={region} className="flex items-center gap-2 text-sm text-navy">
            <input
              type="checkbox"
              name="free_delivery_regions"
              value={region}
              defaultChecked={places.regions.includes(region)}
              disabled={country}
              className="h-4 w-4 accent-[#14213D]"
            />
            {region}
          </label>
        ))}
      </div>
      <p className="mt-1 text-xs text-[#6B7280]">Shown on the product page. Tick the regions, or choose all of Tanzania.</p>
    </div>
  );
}

function padFeatures(list: string[] | null | undefined) {
  const cleaned = publicFeatures(list).map((s) => s.trim()).filter(Boolean);
  if (cleaned.length >= 3) return cleaned;
  return [...cleaned, ...Array(3 - cleaned.length).fill("")];
}

async function fileToUpload(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5_000_000) {
    throw new Error("Use JPG/PNG/WebP under 5MB");
  }
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return {
    name: file.name,
    type: file.type as "image/jpeg" | "image/png" | "image/webp",
    base64: btoa(binary),
  };
}

type ProductRow = Awaited<ReturnType<typeof listAdminProducts>>[number];
type Cat = Awaited<ReturnType<typeof listAdminCategories>>[number];

type AngleSlotState = {
  existingUrl: string | null;
  previewUrl: string | null;
  file: File | null;
  clear: boolean;
};

function emptyVideo(): AngleSlotState {
  return { existingUrl: null, previewUrl: null, file: null, clear: false };
}

function videoFromProduct(p: ProductRow | null): AngleSlotState {
  if (!p) return emptyVideo();
  const row = sortedProductImages(p.product_images).find((item) => (item.sort_order ?? 0) === 2);
  const url = row?.image_url?.trim() || null;
  return { existingUrl: url, previewUrl: url, file: null, clear: false };
}

function emptyAngleSlots(): AngleSlotState[] {
  return PRODUCT_ANGLE_SLOTS.map(() => ({
    existingUrl: null,
    previewUrl: null,
    file: null,
    clear: false,
  }));
}

function anglesFromProduct(p: ProductRow | null): AngleSlotState[] {
  const slots = emptyAngleSlots();
  if (!p) return slots;
  const rows = sortedProductImages(p.product_images);
  for (const row of rows) {
    const order = row.sort_order ?? 0;
    if (order < 0 || order > 1) continue;
    const url = row.image_url?.trim() || (row.image_key ? imageFor(row.image_key) : null);
    slots[order] = { existingUrl: row.image_url?.trim() || null, previewUrl: url, file: null, clear: false };
  }
  if (!rows.length) {
    const url = p.image_url?.trim() || (p.image_key ? imageFor(p.image_key) : null);
    if (url) {
      slots[0] = { existingUrl: p.image_url?.trim() || null, previewUrl: url, file: null, clear: false };
    }
  }
  return slots;
}

function OptionNameList({
  label,
  hint,
  placeholderEn,
  placeholderSw,
  rows,
  draftEn,
  draftSw,
  onDraftEn,
  onDraftSw,
  onAdd,
  onRename,
  onRemove,
}: {
  label: string;
  hint: string;
  placeholderEn: string;
  placeholderSw: string;
  rows: LocalizedOption[];
  draftEn: string;
  draftSw: string;
  onDraftEn: (value: string) => void;
  onDraftSw: (value: string) => void;
  onAdd: () => void;
  onRename: (index: number, next: LocalizedOption) => boolean;
  onRemove: (value: string) => void;
}) {
  const [englishDrafts, setEnglishDrafts] = useState<Record<number, string>>({});

  function addFromKeyboard(event: KeyboardEvent) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    onAdd();
  }

  return (
    <div className="md:col-span-2">
      <label className="field-label">{label}</label>
      <p className="mb-2 text-xs text-muted-foreground">{hint}</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <input
          className="field-input"
          value={draftEn}
          placeholder={placeholderEn}
          onChange={(e) => onDraftEn(e.target.value)}
          onKeyDown={addFromKeyboard}
        />
        <input
          className="field-input"
          value={draftSw}
          placeholder={placeholderSw}
          onChange={(e) => onDraftSw(e.target.value)}
          onKeyDown={addFromKeyboard}
        />
        <button type="button" className="btn-base btn-outline-navy shrink-0" onClick={onAdd}>
          Add
        </button>
      </div>
      {rows.length > 0 && (
        <ul className="mt-3 space-y-2">
          {rows.map((row, index) => (
            <li key={`${row.en}-${index}`} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <input
                className="field-input"
                value={englishDrafts[index] ?? row.en}
                aria-label={`${label} English ${index + 1}`}
                onChange={(e) => setEnglishDrafts((drafts) => ({ ...drafts, [index]: e.target.value }))}
                onBlur={() => {
                  const next = (englishDrafts[index] ?? row.en).trim();
                  if (onRename(index, { en: next, sw: row.sw })) {
                    setEnglishDrafts((drafts) => {
                      const copy = { ...drafts };
                      delete copy[index];
                      return copy;
                    });
                  }
                }}
              />
              <input
                className="field-input"
                value={row.sw}
                placeholder={placeholderSw}
                aria-label={`${label} Kiswahili ${index + 1}`}
                onChange={(e) => onRename(index, { en: row.en, sw: e.target.value })}
              />
              <button
                type="button"
                className="grid h-10 w-10 place-items-center rounded-lg border border-border text-muted-foreground hover:border-destructive/40 hover:text-destructive"
                onClick={() => onRemove(row.en)}
                aria-label={`Remove ${row.en}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const Route = createFileRoute("/admin/products")({
  validateSearch: (s: Record<string, unknown>): { q?: string } =>
    typeof s["q"] === "string" && s["q"].trim() ? { q: s["q"].trim().slice(0, 80) } : {},
  head: () => ({ meta: [{ title: "Products — Admin" }, { name: "robots", content: "noindex" }] }),
  component: AdminProductsPage,
});

type StatusTab = "all" | "active" | "draft" | "archived";

function productStatus(p: ProductRow) {
  return p.status ?? "active";
}

/** Discount shown on the storefront: the set percent, or the saving against the old price. */
function effectiveDiscount(p: ProductRow) {
  if (p.discount_percent) return p.discount_percent;
  const old = Number(p.compare_at_price ?? 0);
  const price = Number(p.price);
  return old > price && price > 0 ? Math.round(((old - price) / old) * 100) : null;
}

function numberOrNull(value: FormDataEntryValue | null) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function AdminProductsPage() {
  const listProducts = useServerFn(listAdminProducts);
  const listCats = useServerFn(listAdminCategories);
  const save = useServerFn(upsertAdminProduct);
  const signVideo = useServerFn(signProductVideoUpload);
  const signPhoto = useServerFn(signProductPhotoUpload);
  const remove = useServerFn(deleteAdminProduct);
  const setStock = useServerFn(updateProductStock);
  const setStatus = useServerFn(setAdminProductStatus);
  const search = Route.useSearch();

  const [products, setProducts] = useState<ProductRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState(search.q ?? "");
  const [tab, setTab] = useState<StatusTab>("all");
  const [cats, setCats] = useState<Cat[]>([]);
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [copying, setCopying] = useState<ProductRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [featureRows, setFeatureRows] = useState<string[]>(["", "", ""]);
  const [angles, setAngles] = useState<AngleSlotState[]>(emptyAngleSlots);
  const [video, setVideo] = useState<AngleSlotState>(emptyVideo);
  const [colorRows, setColorRows] = useState<CatalogColor[]>([]);
  const [draftHex, setDraftHex] = useState("#8B5A2B");
  const [draftColorName, setDraftColorName] = useState("");
  const [materialRows, setMaterialRows] = useState<LocalizedOption[]>([]);
  const [materialDraftEn, setMaterialDraftEn] = useState("");
  const [materialDraftSw, setMaterialDraftSw] = useState("");
  const [dimensionRows, setDimensionRows] = useState<LocalizedOption[]>([]);
  const [dimensionDraftEn, setDimensionDraftEn] = useState("");
  const [dimensionDraftSw, setDimensionDraftSw] = useState("");
  const [priceMap, setPriceMap] = useState<Record<string, string>>({});

  async function refresh() {
    const [p, c] = await Promise.all([listProducts(), listCats()]);
    setProducts(p);
    setCats(c);
    setLoaded(true);
  }

  useEffect(() => {
    refresh().catch((e) => toast.error(e instanceof Error ? e.message : "Load failed"));
  }, []);

  useEffect(() => {
    if (search.q) setQ(search.q);
  }, [search.q]);

  /** Migration 0007 adds `status`; before it, products can only be deleted. */
  const extendedReady = !loaded || !products.length || products.some((p) => p.status !== undefined);
  const searched = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return products;
    return products.filter((p) =>
      [p.name, p.name_sw, p.slug, p.sku, p.categories?.name].some((v) => v?.toLowerCase().includes(term)),
    );
  }, [products, q]);
  const tabs = (["all", "active", "draft", "archived"] as const).map((id) => ({
    id,
    label: id === "all" ? "All" : humanize(id),
    count: id === "all" ? searched.length : searched.filter((p) => productStatus(p) === id).length,
  }));
  const shown = tab === "all" ? searched : searched.filter((p) => productStatus(p) === tab);

  async function onStatus(p: ProductRow, status: "active" | "draft" | "archived") {
    try {
      await setStatus({ data: { id: p.id, status } });
      toast.success(status === "archived" ? `${p.name} archived` : status === "active" ? `${p.name} is live` : `${p.name} moved to drafts`);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    }
  }

  async function onStockBlur(id: string, stock: number, available: boolean) {
    try {
      await setStock({ data: { id, stock_quantity: stock, is_available: available } });
      toast.success("Stock updated");
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Stock update failed");
    }
  }

  async function onDelete(id: string) {
    if (!confirm("Delete this product permanently? Its photos are removed too. Archive it instead to keep order history tidy.")) return;
    try {
      await remove({ data: { id } });
      toast.success("Deleted");
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    }
  }

  function resetFormExtras(p: ProductRow | null) {
    setFeatureRows(padFeatures(p?.features));
    setAngles(anglesFromProduct(p));
    setVideo(videoFromProduct(p));
    setColorRows((p?.available_colors ?? []).map(parseCatalogColor));
    setDraftHex("#8B5A2B");
    setDraftColorName("");
    setMaterialRows(parseLocalizedOptions(p?.material));
    setMaterialDraftEn("");
    setMaterialDraftSw("");
    setDimensionRows(parseLocalizedOptions(p?.dimensions));
    setDimensionDraftEn("");
    setDimensionDraftSw("");
    const nextPrices: Record<string, string> = {};
    for (const row of parseOptionPrices(p?.features)) {
      nextPrices[optionPriceKey(row.material, row.dimension)] = String(row.price);
    }
    setPriceMap(nextPrices);
  }

  function renameOption(kind: "material" | "dimension", index: number, next: LocalizedOption) {
    const rows = kind === "material" ? materialRows : dimensionRows;
    const current = rows[index];
    const cleaned = { en: next.en.trim(), sw: next.sw.trim() };
    if (!current || !cleaned.en) return false;
    if (rows.some((row, i) => i !== index && row.en.toLowerCase() === cleaned.en.toLowerCase())) return false;
    const setRows = kind === "material" ? setMaterialRows : setDimensionRows;
    setRows(rows.map((row, i) => (i === index ? cleaned : row)));
    if (cleaned.en !== current.en) {
      setPriceMap((map) => {
        const renamed: Record<string, string> = { ...map };
        for (const key of Object.keys(map)) {
          const [material = "", dimension = ""] = key.split("\u001f");
          const hit = kind === "material" ? material === current.en : dimension === current.en;
          if (!hit) continue;
          const value = map[key] ?? "";
          delete renamed[key];
          renamed[optionPriceKey(kind === "material" ? cleaned.en : material, kind === "dimension" ? cleaned.en : dimension)] = value;
        }
        return renamed;
      });
    }
    return true;
  }

  function removeOption(kind: "material" | "dimension", value: string) {
    if (kind === "material") setMaterialRows((rows) => rows.filter((row) => row.en !== value));
    else setDimensionRows((rows) => rows.filter((row) => row.en !== value));
    setPriceMap((map) => {
      const next = { ...map };
      for (const key of Object.keys(next)) {
        const [material = "", dimension = ""] = key.split("\u001f");
        if ((kind === "material" && material === value) || (kind === "dimension" && dimension === value)) delete next[key];
      }
      return next;
    });
  }

  function openCreate() {
    setCreating(true);
    setEditing(null);
    setCopying(null);
    resetFormExtras(null);
  }

  function openEdit(p: ProductRow) {
    setEditing(p);
    setCopying(null);
    setCreating(false);
    resetFormExtras(p);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openDuplicate(p: ProductRow) {
    setCopying(p);
    setEditing(null);
    setCreating(true);
    resetFormExtras(p);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeForm() {
    setAngles((prev) => {
      prev.forEach((slot) => {
        if (slot.file && slot.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(slot.previewUrl);
      });
      return emptyAngleSlots();
    });
    setVideo((prev) => {
      if (prev.file && prev.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(prev.previewUrl);
      return emptyVideo();
    });
    setCreating(false);
    setEditing(null);
    setCopying(null);
  }

  function setVideoFile(file: File | null) {
    setVideo((prev) => {
      if (prev.file && prev.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(prev.previewUrl);
      if (!file) {
        return { existingUrl: prev.existingUrl, previewUrl: prev.clear ? null : prev.existingUrl, file: null, clear: prev.clear };
      }
      return { existingUrl: prev.existingUrl, previewUrl: URL.createObjectURL(file), file, clear: false };
    });
  }

  function clearVideo() {
    setVideo((prev) => {
      if (prev.file && prev.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(prev.previewUrl);
      return { existingUrl: prev.existingUrl, previewUrl: null, file: null, clear: Boolean(prev.existingUrl) };
    });
  }

  function setAngleFile(slot: number, file: File | null) {
    setAngles((prev) =>
      prev.map((row, i) => {
        if (i !== slot) return row;
        if (row.file && row.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(row.previewUrl);
        if (!file) {
          return {
            existingUrl: row.existingUrl,
            previewUrl: row.clear ? null : row.existingUrl,
            file: null,
            clear: row.clear,
          };
        }
        return {
          existingUrl: row.existingUrl,
          previewUrl: URL.createObjectURL(file),
          file,
          clear: false,
        };
      }),
    );
  }

  function clearAngle(slot: number) {
    setAngles((prev) =>
      prev.map((row, i) => {
        if (i !== slot) return row;
        if (row.file && row.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(row.previewUrl);
        return {
          existingUrl: row.existingUrl,
          previewUrl: null,
          file: null,
          clear: Boolean(row.existingUrl),
        };
      }),
    );
  }

  async function onSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const basePrice = Number(fd.get("price") || 0);
    const optionPrices: OptionPrice[] = [];
    const cell = (material: string, dimension: string) => {
      const raw = priceMap[optionPriceKey(material, dimension)];
      if (raw == null || raw.trim() === "") return basePrice;
      const amount = Number(raw);
      return Number.isFinite(amount) && amount >= 0 ? amount : basePrice;
    };
    if (materialRows.length && dimensionRows.length) {
      for (const material of materialRows) {
        for (const dimension of dimensionRows) {
          optionPrices.push({ material: material.en, dimension: dimension.en, price: cell(material.en, dimension.en) });
        }
      }
    } else if (materialRows.length) {
      for (const material of materialRows) optionPrices.push({ material: material.en, dimension: "", price: cell(material.en, "") });
    } else if (dimensionRows.length) {
      for (const dimension of dimensionRows) optionPrices.push({ material: "", dimension: dimension.en, price: cell("", dimension.en) });
    }
    const features = [...featureRows.map((s) => s.trim()).filter(Boolean), ...encodeOptionPrices(optionPrices)];
    const colors = colorRows.map((color) => color.stored);

    // Busy from the start: adding the logo to a video can take a minute.
    setBusy(true);
    try {
      const discount = numberOrNull(fd.get("discount_percent"));
      if (discount != null && (discount < 1 || discount > 90)) throw new Error("Discount must be between 1 and 90%");
      const compareAt = numberOrNull(fd.get("compare_at_price"));
      if (compareAt != null && compareAt > 0 && compareAt <= basePrice) {
        throw new Error("The old price must be higher than the current price");
      }

      const angle_uploads: { slot: number; file: Awaited<ReturnType<typeof fileToUpload>> }[] = [];
      const angle_urls: { slot: number; url: string }[] = [];
      for (let slot = 0; slot < angles.length; slot++) {
        const a = angles[slot];
        if (!a?.file) continue;
        try {
          // Shop copies get the GK Furnish logo. No unmarked fallback, so every shown photo has it.
          const url = await uploadProductPhoto(a.file, () => signPhoto({ data: { ext: "webp" } }));
          angle_urls.push({ slot, url });
        } catch (err) {
          const reason = err instanceof Error && err.message ? ` (${err.message})` : "";
          throw new Error(`Photo ${slot + 1} could not be prepared with the logo${reason}. Use a JPG, PNG or WebP photo.`);
        }
      }
      const clear_angle_slots = angles
        .map((a, slot) => (a?.clear && !a.file ? slot : -1))
        .filter((slot) => slot >= 0);

      let video_url = "";
      if (video.file) {
        if (!["video/mp4", "video/webm"].includes(video.file.type) || video.file.size > 60_000_000) {
          throw new Error("Use an MP4 or WebM video under 60MB");
        }
        // Burn the GK Furnish logo into the video before it is stored. Runs in this browser.
        const progress = toast.loading("Adding the GK Furnish logo to the video…");
        let marked: File;
        try {
          const { watermarkVideo } = await import("@/lib/video-watermark");
          marked = await watermarkVideo(video.file, (ratio) =>
            toast.loading(`Adding the GK Furnish logo to the video… ${Math.round(ratio * 100)}%`, { id: progress }),
          );
        } catch (err) {
          toast.dismiss(progress);
          throw new Error(err instanceof Error ? err.message : "The video could not be prepared with the logo.");
        }
        toast.dismiss(progress);
        if (marked.size > 20_000_000) throw new Error("The video is still over 20MB with the logo. Use a shorter clip.");
        const signed = await signVideo({ data: { ext: "mp4" } });
        const { error: upErr } = await supabase.storage
          .from("product-images")
          .uploadToSignedUrl(signed.path, signed.token, marked, { contentType: "video/mp4", cacheControl: UPLOAD_CACHE_SECONDS });
        if (upErr) throw new Error(upErr.message);
        video_url = signed.publicUrl;
      }

      const saved = await save({
        data: {
          extended: {
            sku: String(fd.get("sku") ?? ""),
            status: String(fd.get("status") ?? "active") as "active" | "draft" | "archived",
            source_type: String(fd.get("source_type") ?? "in_house") as "in_house" | "partner",
            is_customisable: fd.get("is_customisable") === "on",
            finish: String(fd.get("finish") ?? ""),
            finish_sw: String(fd.get("finish_sw") ?? ""),
            care_info: String(fd.get("care_info") ?? ""),
            care_info_sw: String(fd.get("care_info_sw") ?? ""),
            compare_at_price: compareAt && compareAt > 0 ? compareAt : null,
            discount_percent: discount == null ? null : Math.round(discount),
            ...freeDeliveryInput(fd),
            stock_display: String(fd.get("stock_display") ?? "label") as "label" | "count",
            available_region: TZ_REGIONS.find((region) => region === String(fd.get("available_region") ?? "")) ?? null,
            item_condition: fd.get("item_condition") === "used" ? "used" : "new",
          },
          size: {
            width_cm: optionalCm(fd.get("width_cm")),
            depth_cm: optionalCm(fd.get("depth_cm")),
            height_cm: optionalCm(fd.get("height_cm")),
            capacity_text_en: String(fd.get("capacity_text_en") ?? "").trim() || null,
            capacity_text_sw: String(fd.get("capacity_text_sw") ?? "").trim() || null,
            availability_type: fd.get("availability_type") === "ready" || fd.get("availability_type") === "made_to_order"
              ? (fd.get("availability_type") as "ready" | "made_to_order")
              : null,
            lead_time_days: optionalDays(fd.get("lead_time_days")),
            price_hint_tzs_from: optionalCm(fd.get("price_hint_tzs_from")),
          },
          id: editing?.id,
          category_id: String(fd.get("category_id")),
          name: String(fd.get("name")),
          name_sw: String(fd.get("name_sw") ?? ""),
          slug: String(fd.get("slug") ?? ""),
          description: String(fd.get("description") ?? ""),
          description_sw: String(fd.get("description_sw") ?? ""),
          short_description: String(fd.get("short_description") ?? ""),
          price: Number(fd.get("price") || 0),
          material: joinLocalizedOptions(materialRows),
          dimensions: joinLocalizedOptions(dimensionRows),
          features,
          available_colors: colors,
          stock_quantity: Number(fd.get("stock_quantity") || 0),
          is_available: fd.get("is_available") === "on",
          is_featured: fd.get("is_featured") === "on",
          image_key: String(fd.get("image_key") ?? ""),
          angle_uploads: angle_uploads.length ? angle_uploads : undefined,
          angle_urls: angle_urls.length ? angle_urls : undefined,
          clear_angle_slots: clear_angle_slots.length ? clear_angle_slots : undefined,
          video_url,
          clear_video: Boolean(video.clear && !video.file),
          ...(editing
            ? {}
            : {
                keep_image_urls: angles.flatMap((slot, index) =>
                  slot.existingUrl && !slot.file && !slot.clear ? [{ slot: index, url: slot.existingUrl }] : [],
                ),
                ...(video.existingUrl && !video.file && !video.clear ? { clone_video_url: video.existingUrl } : {}),
              }),
        },
      });
      const savedStatus = String(fd.get("status") ?? "active");
      toast.success(
        copying
          ? savedStatus === "active"
            ? "Copy is now in the shop"
            : "Copy saved"
          : editing
            ? "Product updated"
            : "Product created",
      );
      if (saved.notice) {
        const prefix = saved.extendedSaved ? "" : "SKU, status, discount and delivery fields were not saved. ";
        toast.info(`${prefix}${saved.notice}`, { duration: 10000 });
      }
      closeForm();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  const formOpen = creating || editing;
  const prefill = editing ?? copying;

  const productColumns: Column<ProductRow>[] = [
    {
      key: "product",
      header: "Product",
      cell: (p) => (
        <div className="flex min-w-[14rem] items-center gap-3">
          <img src={productImageSrc(p)} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover ring-1 ring-[#E5E5E5]" />
          <div className="min-w-0">
            <p className="truncate font-semibold text-navy">{p.name}</p>
            <p className="truncate text-xs text-[#6B7280]">
              {[p.sku, p.categories?.name, p.available_region].filter(Boolean).join(" · ") || p.slug}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: "media",
      header: "Media",
      className: "hidden lg:table-cell",
      cell: (p) => {
        const rows = sortedProductImages(p.product_images);
        const photos = rows.filter((r) => r.image_url && (r.sort_order ?? 0) <= 1).length;
        const video = rows.some((r) => r.image_url && (r.sort_order ?? 0) === 2);
        return (
          <StatusPill tone={photos >= 2 ? "success" : photos > 0 ? "processing" : "neutral"}>
            {photos}/2 photos{video ? " · video" : ""}
          </StatusPill>
        );
      },
    },
    { key: "price", header: "Price", cell: (p) => productPrice(p) },
    { key: "stock", header: "Stock", cell: (p) => stockInput(p) },
    {
      key: "status",
      header: "Status",
      cell: (p) => (
        <div className="flex flex-col items-start gap-1">
          <StatusPill tone={productStatusTone(productStatus(p))}>{humanize(productStatus(p))}</StatusPill>
          {!p.is_available && productStatus(p) === "active" && <StatusPill>Unavailable</StatusPill>}
        </div>
      ),
    },
    { key: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: (p) => productActions(p) },
  ];

  return (
    <div>
      <AdminPageHeader
        title="Products"
        description="Catalogue items with prices per material and size, photos, video and stock."
        action={
          <button type="button" className={btn("gold", undefined, "hidden lg:inline-flex")} onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add product
          </button>
        }
      />

      {!formOpen && (
        <QuickAddProduct
          categories={cats}
          onCreated={() => {
            void listProducts().then(setProducts);
          }}
          onMore={openCreate}
        />
      )}

      {formOpen && (
        <AdminCard className="mb-6">
          <form key={editing?.id ?? (copying ? `copy-${copying.id}` : "new")} onSubmit={onSave} className="grid gap-3 md:grid-cols-2">
            <div className="flex items-center justify-between gap-2 md:col-span-2">
              <div>
                <h2 className="text-base font-semibold text-navy">
                  {copying ? `Copy of ${copying.name}` : editing ? `Edit ${editing.name}` : "New product"}
                </h2>
                {copying && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    The copy keeps the original price, options, photos, stock and shop settings. Change the name or anything else, then save. It appears in the shop when its status is Active.
                  </p>
                )}
              </div>
              <button type="button" className={btn("ghost", "sm")} onClick={closeForm} aria-label="Close form">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="field-label">Name (EN) *</label>
              <input name="name" required className="field-input" defaultValue={copying ? `${copying.name} (copy)` : prefill?.name ?? ""} />
            </div>
            <div>
              <label className="field-label">Name (SW)</label>
              <input
                name="name_sw"
                className="field-input"
                defaultValue={copying ? (copying.name_sw ? `${copying.name_sw} (nakala)` : "") : prefill?.name_sw ?? ""}
              />
            </div>
            <div>
              <label className="field-label">Slug</label>
              <input name="slug" className="field-input" placeholder="auto from name" defaultValue={copying ? "" : prefill?.slug ?? ""} />
            </div>
            <div>
              <label className="field-label">Category *</label>
              <select
                name="category_id"
                required
                className="field-input"
                defaultValue={prefill?.category_id ?? cats[0]?.id}
              >
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label">Price (TZS)</label>
              <input
                name="price"
                type="number"
                min={0}
                step={100}
                className="field-input"
                placeholder="Leave empty to ask for the price"
                defaultValue={prefill && Number(prefill.price) > 0 ? prefill.price : ""}
              />
              <p className="mt-1 text-xs text-[#6B7280]">Leave this empty and the shop shows an Ask for price button instead of a price.</p>
            </div>
            <div>
              <label className="field-label">Stock *</label>
              <input
                name="stock_quantity"
                type="number"
                min={0}
                required
                className="field-input"
                defaultValue={prefill?.stock_quantity ?? 0}
              />
            </div>

            <fieldset className="grid gap-3 rounded-xl border border-[#E5E5E5] bg-[#F9FAFB] p-4 md:col-span-2 md:grid-cols-2">
              <legend className="px-1 text-sm font-semibold text-navy">Size and availability</legend>
              <p className="text-xs text-[#6B7280] md:col-span-2">Optional. Leave blank when you do not know. Run 0030_product_size.sql before the first save.</p>
              <div>
                <label className="field-label">Width (cm)</label>
                <input name="width_cm" type="number" min={0} step="0.1" className="field-input" defaultValue={prefill?.width_cm ?? ""} />
              </div>
              <div>
                <label className="field-label">Depth (cm)</label>
                <input name="depth_cm" type="number" min={0} step="0.1" className="field-input" defaultValue={prefill?.depth_cm ?? ""} />
              </div>
              <div>
                <label className="field-label">Height (cm)</label>
                <input name="height_cm" type="number" min={0} step="0.1" className="field-input" defaultValue={prefill?.height_cm ?? ""} />
              </div>
              <div>
                <label className="field-label">Lead time (days)</label>
                <input name="lead_time_days" type="number" min={1} max={365} step={1} className="field-input" defaultValue={prefill?.lead_time_days ?? ""} />
              </div>
              <div>
                <label className="field-label">Availability</label>
                <select name="availability_type" className="field-input" defaultValue={prefill?.availability_type ?? ""}>
                  <option value="">Not set</option>
                  <option value="ready">Ready now</option>
                  <option value="made_to_order">Made to order</option>
                </select>
              </div>
              <div>
                <label className="field-label">From price guide (TZS)</label>
                <input name="price_hint_tzs_from" type="number" min={0} step={100} className="field-input" placeholder="Only if the price box is empty" defaultValue={prefill?.price_hint_tzs_from ?? ""} />
              </div>
              <div>
                <label className="field-label">Capacity (English)</label>
                <input name="capacity_text_en" className="field-input" placeholder="Seats 4" maxLength={80} defaultValue={prefill?.capacity_text_en ?? ""} />
              </div>
              <div>
                <label className="field-label">Capacity (Kiswahili)</label>
                <input name="capacity_text_sw" className="field-input" placeholder="Inakaa watu 4" maxLength={80} defaultValue={prefill?.capacity_text_sw ?? ""} />
              </div>
            </fieldset>

            <fieldset className="grid gap-3 rounded-xl border border-[#E5E5E5] bg-[#F9FAFB] p-4 md:col-span-2 md:grid-cols-2">
              <legend className="px-1 text-sm font-semibold text-navy">Catalogue details</legend>
              {!extendedReady && (
                <div className="md:col-span-2">
                  <AdminNotice tone="pending">
                    These fields are saved once the 0007 database update has been run in Supabase.
                  </AdminNotice>
                </div>
              )}
              <div>
                <label className="field-label">SKU</label>
                <input name="sku" className="field-input font-mono" placeholder="e.g. GK-CHR-001" defaultValue={copying ? "" : prefill?.sku ?? ""} />
              </div>
              <div>
                <label className="field-label">Status</label>
                <select name="status" className="field-input" defaultValue={prefill ? productStatus(prefill) : "active"}>
                  <option value="active">Active — shown in the shop</option>
                  <option value="draft">Draft — hidden while you finish it</option>
                  <option value="archived">Archived — no longer sold</option>
                </select>
              </div>
              <div>
                <label className="field-label">Made by</label>
                <select name="source_type" className="field-input" defaultValue={prefill?.source_type ?? "in_house"}>
                  <option value="in_house">In-house workshop</option>
                  <option value="partner">Partner maker</option>
                </select>
              </div>
              <label className="flex items-center gap-2 self-end pb-2 text-sm text-navy">
                <input type="checkbox" name="is_customisable" defaultChecked={prefill?.is_customisable ?? false} className="h-4 w-4 accent-[#14213D]" />
                Customers can ask for changes (customisable)
              </label>
              <div>
                <label className="field-label">Finish (EN)</label>
                <input name="finish" className="field-input" placeholder="e.g. Matte walnut varnish" defaultValue={prefill?.finish ?? ""} />
              </div>
              <div>
                <label className="field-label">Finish (SW)</label>
                <input name="finish_sw" className="field-input" placeholder="mf. Vanishi ya walnut" defaultValue={prefill?.finish_sw ?? ""} />
              </div>
              <div>
                <label className="field-label">Care info (EN)</label>
                <textarea name="care_info" rows={2} className="field-input" defaultValue={prefill?.care_info ?? ""} />
              </div>
              <div>
                <label className="field-label">Care info (SW)</label>
                <textarea name="care_info_sw" rows={2} className="field-input" defaultValue={prefill?.care_info_sw ?? ""} />
              </div>
              <div>
                <label className="field-label">Old price (TSh)</label>
                <input
                  name="compare_at_price"
                  type="number"
                  min={0}
                  step={100}
                  className="field-input"
                  placeholder="Shown crossed out"
                  defaultValue={prefill?.compare_at_price ?? ""}
                />
                <p className="mt-1 text-xs text-[#6B7280]">Must be higher than the price above. Leave empty when there is no offer.</p>
              </div>
              <div>
                <label className="field-label">Discount badge (%)</label>
                <input
                  name="discount_percent"
                  type="number"
                  min={1}
                  max={90}
                  className="field-input"
                  placeholder="Optional, 1–90"
                  defaultValue={prefill?.discount_percent ?? ""}
                />
                <p className="mt-1 text-xs text-[#6B7280]">Leave empty to work it out from the old price.</p>
              </div>
              <div>
                <label className="field-label">Available in</label>
                <select name="available_region" className="field-input" defaultValue={prefill?.available_region ?? ""}>
                  <option value="">Not set</option>
                  {TZ_REGIONS.map((region) => (
                    <option key={region} value={region}>
                      {region}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-[#6B7280]">Shown on the product card so customers can see where this piece is available.</p>
              </div>
              <div>
                <label className="field-label">Condition</label>
                <select name="item_condition" className="field-input" defaultValue={prefill?.item_condition === "used" ? "used" : "new"}>
                  <option value="new">New</option>
                  <option value="used">Used</option>
                </select>
                <p className="mt-1 text-xs text-[#6B7280]">Shown as a badge on the product card.</p>
              </div>
              <FreeDeliveryFields product={prefill} />
              <div role="radiogroup" aria-label="Stock shown to customers" className="space-y-1.5">
                <p className="field-label !mb-1">Stock shown to customers</p>
                <label className="flex items-center gap-2 text-sm text-navy">
                  <input
                    type="radio"
                    name="stock_display"
                    value="label"
                    defaultChecked={(prefill?.stock_display ?? "label") !== "count"}
                    className="accent-[#14213D]"
                  />
                  Show label: In stock / Made to order
                </label>
                <label className="flex items-center gap-2 text-sm text-navy">
                  <input
                    type="radio"
                    name="stock_display"
                    value="count"
                    defaultChecked={prefill?.stock_display === "count"}
                    className="accent-[#14213D]"
                  />
                  Show exact quantity
                </label>
              </div>
            </fieldset>

            <OptionNameList
              label="Materials customers can choose"
              hint="Add each material in English and Kiswahili. Prices for every size are set below."
              placeholderEn="English, e.g. Hardwood"
              placeholderSw="Kiswahili, e.g. Mbao ngumu"
              rows={materialRows}
              draftEn={materialDraftEn}
              draftSw={materialDraftSw}
              onDraftEn={setMaterialDraftEn}
              onDraftSw={setMaterialDraftSw}
              onAdd={() => {
                const en = materialDraftEn.trim();
                const sw = materialDraftSw.trim();
                if (!en || materialRows.some((row) => row.en.toLowerCase() === en.toLowerCase())) return;
                setMaterialRows((list) => [...list, { en, sw }]);
                setMaterialDraftEn("");
                setMaterialDraftSw("");
              }}
              onRename={(index, next) => renameOption("material", index, next)}
              onRemove={(value) => removeOption("material", value)}
            />
            <OptionNameList
              label="Dimensions customers can choose"
              hint="Add each size in English and Kiswahili, for example 4ft x 6ft."
              placeholderEn="English, e.g. 5ft x 6ft"
              placeholderSw="Kiswahili, e.g. 5ft kwa 6ft"
              rows={dimensionRows}
              draftEn={dimensionDraftEn}
              draftSw={dimensionDraftSw}
              onDraftEn={setDimensionDraftEn}
              onDraftSw={setDimensionDraftSw}
              onAdd={() => {
                const en = dimensionDraftEn.trim();
                const sw = dimensionDraftSw.trim();
                if (!en || dimensionRows.some((row) => row.en.toLowerCase() === en.toLowerCase())) return;
                setDimensionRows((list) => [...list, { en, sw }]);
                setDimensionDraftEn("");
                setDimensionDraftSw("");
              }}
              onRename={(index, next) => renameOption("dimension", index, next)}
              onRemove={(value) => removeOption("dimension", value)}
            />
            {(materialRows.length > 0 || dimensionRows.length > 0) && (
              <div className="md:col-span-2">
                <label className="field-label">Price for each material and size</label>
                <p className="mb-2 text-xs text-muted-foreground">
                  Each material paired with each size has its own price. Empty cells use the product price above.
                </p>
                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full min-w-[20rem] text-sm">
                    <thead>
                      <tr className="bg-secondary/50 text-left">
                        {materialRows.length > 0 && <th className="p-2 font-medium text-navy">Material</th>}
                        {(dimensionRows.length ? dimensionRows : [{ en: "", sw: "" }]).map((dimension) => (
                          <th key={dimension.en || "price"} className="p-2 font-medium text-navy">
                            {dimension.en ? (
                              <>
                                {dimension.en}
                                {dimension.sw && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{dimension.sw}</span>}
                              </>
                            ) : (
                              "Price (TZS)"
                            )}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(materialRows.length ? materialRows : [{ en: "", sw: "" }]).map((material) => (
                        <tr key={material.en || "price-row"} className="border-t border-border">
                          {materialRows.length > 0 && (
                            <td className="p-2 font-medium text-navy">
                              {material.en}
                              {material.sw && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{material.sw}</span>}
                            </td>
                          )}
                          {(dimensionRows.length ? dimensionRows : [{ en: "", sw: "" }]).map((dimension) => {
                            const key = optionPriceKey(material.en, dimension.en);
                            return (
                              <td key={key} className="p-2">
                                <input
                                  type="number"
                                  min={0}
                                  step={100}
                                  className="field-input !h-9 min-w-28"
                                  placeholder={String(prefill?.price ?? 0)}
                                  value={priceMap[key] ?? ""}
                                  onChange={(e) => setPriceMap((map) => ({ ...map, [key]: e.target.value }))}
                                  aria-label={`Price for ${[material.en, dimension.en].filter(Boolean).join(" and ") || "this option"}`}
                                />
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            <div className="md:col-span-2">
              <label className="field-label">Short description</label>
              <input
                name="short_description"
                className="field-input"
                defaultValue={prefill?.short_description ?? ""}
              />
            </div>
            <div>
              <label className="field-label">Description (EN)</label>
              <textarea name="description" rows={3} className="field-input" defaultValue={prefill?.description ?? ""} />
            </div>
            <div>
              <label className="field-label">Description (SW)</label>
              <textarea
                name="description_sw"
                rows={3}
                className="field-input"
                defaultValue={prefill?.description_sw ?? ""}
              />
            </div>
            <div className="md:col-span-2">
              <div className="mb-2 flex items-center justify-between gap-2">
                <label className="field-label !mb-0">Unique features</label>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-navy underline-offset-2 hover:underline"
                  onClick={() => setFeatureRows((rows) => [...rows, ""])}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add feature
                </button>
              </div>
              <p className="mb-3 text-xs text-muted-foreground">
                Start with three highlights — add or remove as needed. Shown as feature cards on the product page.
              </p>
              <div className="space-y-2">
                {featureRows.map((row, i) => (
                  <div key={i} className="flex gap-2">
                    <span className="grid h-10 w-8 shrink-0 place-items-center rounded-lg bg-secondary text-xs font-bold text-navy">
                      {i + 1}
                    </span>
                    <input
                      className="field-input"
                      value={row}
                      placeholder={
                        i === 0
                          ? "e.g. Solid hardwood frame"
                          : i === 1
                            ? "e.g. Fits small rooms"
                            : i === 2
                              ? "e.g. Easy to assemble"
                              : "Another unique feature"
                      }
                      onChange={(e) =>
                        setFeatureRows((rows) => rows.map((r, idx) => (idx === i ? e.target.value : r)))
                      }
                    />
                    <button
                      type="button"
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border text-muted-foreground hover:border-destructive/40 hover:text-destructive"
                      onClick={() =>
                        setFeatureRows((rows) => (rows.length <= 1 ? [""] : rows.filter((_, idx) => idx !== i)))
                      }
                      aria-label="Remove feature"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
            <div className="md:col-span-2">
              <label className="field-label">Colours customers can choose</label>
              <p className="mb-3 text-xs text-muted-foreground">
                Pick a colour from the hexagon, or type a hex code, then add it to this product.
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <label className="relative grid h-14 w-14 cursor-pointer place-items-center">
                  <HexSwatch hex={normalizeHex(draftHex) ?? "#8B5A2B"} className="h-14 w-14" />
                  <input
                    type="color"
                    value={normalizeHex(draftHex) ?? "#8B5A2B"}
                    onChange={(e) => setDraftHex(e.target.value.toUpperCase())}
                    className="absolute inset-0 cursor-pointer opacity-0"
                    aria-label="Choose a hex colour"
                  />
                </label>
                <div>
                  <label className="field-label" htmlFor="color-hex">Hex</label>
                  <input
                    id="color-hex"
                    className="field-input w-32 font-mono uppercase"
                    value={draftHex}
                    onChange={(e) => setDraftHex(e.target.value)}
                    placeholder="#8B5A2B"
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="color-name">Name (optional)</label>
                  <input
                    id="color-name"
                    className="field-input w-40"
                    value={draftColorName}
                    onChange={(e) => setDraftColorName(e.target.value)}
                    placeholder="Walnut"
                  />
                </div>
                <button
                  type="button"
                  className="btn-base btn-outline-navy"
                  onClick={() => {
                    const stored = serializeCatalogColor(draftHex, draftColorName);
                    if (!stored) {
                      toast.error("Enter a hex colour like #8B5A2B");
                      return;
                    }
                    if (colorRows.some((row) => row.stored.toLowerCase() === stored.toLowerCase())) return;
                    setColorRows((rows) => [...rows, parseCatalogColor(stored)]);
                    setDraftColorName("");
                  }}
                >
                  Add colour
                </button>
              </div>
              {colorRows.length > 0 && (
                <ul className="mt-4 flex flex-wrap gap-3">
                  {colorRows.map((row) => (
                    <li key={row.stored} className="flex items-center gap-2 rounded-xl border border-border bg-background px-2 py-2">
                      <HexSwatch hex={row.hex} label={row.label} />
                      <span className="text-sm text-navy">
                        {row.label}
                        {row.hex && row.label !== row.hex && (
                          <span className="mt-0.5 block font-mono text-[0.65rem] text-muted-foreground">{row.hex}</span>
                        )}
                      </span>
                      <button
                        type="button"
                        className="grid h-7 w-7 place-items-center rounded-full text-muted-foreground hover:text-destructive"
                        onClick={() => setColorRows((rows) => rows.filter((item) => item.stored !== row.stored))}
                        aria-label={`Remove ${row.label}`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="md:col-span-2">
              <label className="field-label">Bundled image key (fallback)</label>
              <input
                name="image_key"
                className="field-input max-w-md"
                placeholder="chairs, tables…"
                defaultValue={prefill?.image_key ?? ""}
              />
            </div>

            <div className="md:col-span-2">
              <label className="field-label">Product photos</label>
              <p className="mb-3 text-xs text-muted-foreground">
                Add two photos and one video. Photos: JPG, PNG or WebP · max 5MB each. The GK Furnish logo is added to every photo and video the shop shows.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                {PRODUCT_ANGLE_SLOTS.map((meta, slot) => {
                  const a = angles[slot] ?? emptyAngleSlots()[slot]!;
                  const shown = a.previewUrl;
                  return (
                    <div
                      key={meta.order}
                      className="overflow-hidden rounded-2xl border border-border/80 bg-secondary/30 transition-colors hover:border-gold/35"
                    >
                      <div className="relative aspect-[4/5] bg-background">
                        {shown ? (
                          <img src={shown} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <div className="grid h-full place-items-center text-muted-foreground">
                            <span className="inline-flex flex-col items-center gap-2 text-xs">
                              <ImagePlus className="h-6 w-6 opacity-50" />
                              No photo
                            </span>
                          </div>
                        )}
                        {shown && (
                          <button
                            type="button"
                            onClick={() => clearAngle(slot)}
                            className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-navy/80 text-white transition-colors hover:bg-destructive"
                            aria-label={`Remove ${meta.label}`}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="space-y-2 p-3">
                        <div>
                          <p className="text-sm font-semibold text-navy">{meta.label}</p>
                          <p className="text-[0.7rem] text-muted-foreground">{meta.hint}</p>
                        </div>
                        <label className="btn-base btn-outline-navy !h-9 w-full cursor-pointer text-xs">
                          {shown ? "Replace" : "Upload"}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="sr-only"
                            onChange={(e) => setAngleFile(slot, e.target.files?.[0] ?? null)}
                          />
                        </label>
                        {shown && (
                          <button
                            type="button"
                            className="btn-base btn-outline-navy !h-9 w-full text-xs"
                            onClick={() => {
                              const source = a.file ?? a.existingUrl ?? shown;
                              const base = `${prefill?.slug || "product"}-${meta.label.toLowerCase().replace(/\s+/g, "-")}`;
                              downloadToDevice(source, photoFileName(base, source)).catch(() => {
                                toast.error("Could not download this photo");
                              });
                            }}
                          >
                            <Download className="h-3.5 w-3.5" />
                            Download
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div className="overflow-hidden rounded-2xl border border-border/80 bg-secondary/30 transition-colors hover:border-gold/35">
                  <div className="relative aspect-[4/5] bg-background">
                    {video.previewUrl ? (
                      <video src={video.previewUrl} muted playsInline controls className="h-full w-full object-cover" />
                    ) : (
                      <div className="grid h-full place-items-center text-muted-foreground">
                        <span className="inline-flex flex-col items-center gap-2 text-xs">
                          <ImagePlus className="h-6 w-6 opacity-50" />
                          No video
                        </span>
                      </div>
                    )}
                    {video.previewUrl && (
                      <button
                        type="button"
                        onClick={clearVideo}
                        className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-navy/80 text-white transition-colors hover:bg-destructive"
                        aria-label="Remove video"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="space-y-2 p-3">
                    <div>
                      <p className="text-sm font-semibold text-navy">Product video</p>
                      <p className="text-[0.7rem] text-muted-foreground">Loops when the product card is on screen. MP4 or WebM · max 60MB. The GK Furnish logo is added before upload (the first video takes longer while the tool loads).</p>
                    </div>
                    <label className="btn-base btn-outline-navy !h-9 w-full cursor-pointer text-xs">
                      {video.previewUrl ? "Replace" : "Upload"}
                      <input
                        type="file"
                        accept="video/mp4,video/webm"
                        className="sr-only"
                        onChange={(e) => setVideoFile(e.target.files?.[0] ?? null)}
                      />
                    </label>
                    {video.previewUrl && (
                      <button
                        type="button"
                        className="btn-base btn-outline-navy !h-9 w-full text-xs"
                        onClick={() => {
                          const source = video.file ?? video.existingUrl ?? video.previewUrl;
                          if (!source) return;
                          const base = `${prefill?.slug || "product"}-video`;
                          downloadToDevice(source, photoFileName(base, source)).catch(() => {
                            toast.error("Could not download this video");
                          });
                        }}
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-6 md:col-span-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="is_available" defaultChecked={prefill?.is_available ?? true} /> Available
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="is_featured" defaultChecked={prefill?.is_featured ?? false} /> Featured
              </label>
            </div>
            <div className="flex gap-2 md:col-span-2">
              <button type="submit" className="btn-base btn-gold" disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
              <button type="button" className="btn-base btn-outline-navy" onClick={closeForm}>
                Cancel
              </button>
            </div>
          </form>
        </AdminCard>
      )}

      <div className="mb-4 space-y-3">
        <StatusTabs tabs={extendedReady ? tabs : tabs.slice(0, 1)} value={tab} onChange={setTab} />
        <SearchInput value={q} onChange={setQ} placeholder="Search name, SKU, slug or category" className="max-w-md" />
      </div>

      {!loaded ? (
        <AdminLoading label="Loading products…" />
      ) : (
        <DataTable
          rows={shown}
          columns={productColumns}
          rowKey={(p) => p.id}
          empty={
            <AdminEmpty
              title={products.length ? "No products match" : "No products yet"}
              action={
                !products.length && (
                  <button type="button" className={btn("gold", undefined, "hidden lg:inline-flex")} onClick={openCreate}>
                    <Plus className="h-4 w-4" /> Add product
                  </button>
                )
              }
            >
              {products.length ? "Try another tab or search." : "Add your first catalogue item."}
            </AdminEmpty>
          }
          mobileCard={(p) => (
            <div>
              <div className="flex gap-3">
                <img src={productImageSrc(p)} alt="" className="h-16 w-16 shrink-0 rounded-lg object-cover ring-1 ring-[#E5E5E5]" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="truncate font-semibold text-navy">{p.name}</p>
                    <StatusPill tone={productStatusTone(productStatus(p))}>{humanize(productStatus(p))}</StatusPill>
                  </div>
                  <p className="truncate text-xs text-[#6B7280]">{p.sku || p.categories?.name || p.slug}</p>
                  {productPrice(p)}
                </div>
              </div>
              <div className="mt-3 flex items-center gap-2 border-t border-[#F0F0F0] pt-3">
                {stockInput(p)}
                {productActions(p)}
              </div>
            </div>
          )}
        />
      )}
    </div>
  );

  function productPrice(p: ProductRow) {
    const discount = effectiveDiscount(p);
    const old = Number(p.compare_at_price ?? 0);
    return (
      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {!asksForPrice(p) && (
          <span className="font-semibold text-navy">
            {formatPriceSpan(optionPriceRows(p).map((row) => row.price)) ?? formatPrice(p.price) ?? "—"}
          </span>
        )}
        {old > Number(p.price) && <span className="text-xs text-[#9CA3AF] line-through">{formatPrice(old)}</span>}
        {discount && <StatusPill tone="danger">-{discount}%</StatusPill>}
        {p.item_condition === "used" ? <StatusPill tone="neutral">Used</StatusPill> : p.item_condition === "new" ? <StatusPill tone="success">New</StatusPill> : null}
        {asksForPrice(p) && <StatusPill tone="pending">Ask for price</StatusPill>}
        {freeDeliveryPill(p)}
      </p>
    );
  }

  function stockInput(p: ProductRow) {
    return (
      <label className="flex items-center gap-2 text-xs text-[#6B7280]">
        <span className="md:sr-only">Stock</span>
        <input
          type="number"
          min={0}
          className="h-9 w-20 rounded-lg border border-[#E5E5E5] bg-white px-2 text-sm text-navy focus:border-gold focus:outline-none"
          defaultValue={p.stock_quantity}
          aria-label={`Stock for ${p.name}`}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => {
            const next = Math.max(0, Number(e.target.value) || 0);
            if (next !== p.stock_quantity) void onStockBlur(p.id, next, p.is_available);
          }}
        />
      </label>
    );
  }

  function productActions(p: ProductRow) {
    const status = productStatus(p);
    return (
      <div className="ml-auto flex flex-wrap justify-end gap-1.5">
        <button type="button" className={btn("outline", "sm")} onClick={() => openEdit(p)}>
          <Pencil className="h-3.5 w-3.5" /> Edit
        </button>
        <button type="button" className={btn("outline", "sm")} onClick={() => openDuplicate(p)}>
          <Copy className="h-3.5 w-3.5" /> Duplicate
        </button>
        <button
          type="button"
          className={btn("outline", "sm")}
          aria-label={`Download photos of ${p.name}`}
          onClick={() => {
            const photos = productGalleryItems(p);
            const videoSrc = productVideoSrc(p);
            if (!photos.length && !videoSrc) {
              toast.error("No photos or video to download");
              return;
            }
            void (async () => {
              try {
                for (const [index, photo] of photos.entries()) {
                  await downloadToDevice(photo.src, photoFileName(`${p.slug}-photo-${index + 1}`, photo.src));
                }
                if (videoSrc) await downloadToDevice(videoSrc, photoFileName(`${p.slug}-video`, videoSrc));
                toast.success("Download started");
              } catch {
                toast.error("Could not download the files");
              }
            })();
          }}
        >
          <Download className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Download</span>
        </button>
        {extendedReady && status !== "archived" && (
          <button type="button" className={btn("outline", "sm")} onClick={() => void onStatus(p, "archived")}>
            <Archive className="h-3.5 w-3.5" /> Archive
          </button>
        )}
        {extendedReady && status === "archived" && (
          <button type="button" className={btn("outline", "sm")} onClick={() => void onStatus(p, "active")}>
            <ArchiveRestore className="h-3.5 w-3.5" /> Restore
          </button>
        )}
        {(!extendedReady || status === "archived") && (
          <button type="button" className={btn("danger", "sm")} onClick={() => void onDelete(p.id)}>
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </button>
        )}
      </div>
    );
  }
}
