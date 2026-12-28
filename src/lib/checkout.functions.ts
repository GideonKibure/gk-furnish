import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { formatAmount, SITE } from "@/config/site";
import { optionalSupabaseAuth } from "@/integrations/supabase/customer-auth";
import { CheckoutInput } from "@/lib/checkout-input";
import { chargeNow, existingOrderForRequest, orderAfterPromptFailure } from "@/lib/checkout-quote";
import { composeOrderNotes, parseCatalogColor, parseOptionList, selectedOptionPrice } from "@/lib/order-options";
import { resolveWallet, walletById } from "@/lib/palmpesa";
import { advanceAmount, advanceSettingsFrom, advanceTierFor, balanceDue } from "@/lib/payment-policy";
import { policyAcceptanceStamp, policySettingsFrom } from "@/lib/policy";

const phone = z.string().trim().min(7).max(20).regex(/^[+\d\s()-]+$/);

/** Phone prompts are on for Snippe when its key is set, or for PalmPesa when PAYMENT_MODE is palmpesa. */
async function onlinePaymentsOn() {
  const { onlinePaymentsConfigured } = await import("@/lib/order-payments.server");
  return onlinePaymentsConfigured();
}

/** Public checkout settings. The wallet prompt appears only when a payment key is set on the server. */
export const getCheckoutConfig = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.from("site_settings").select("*").eq("id", 1).maybeSingle();
  const { payAccountsFrom, payMethodsFrom } = await import("@/lib/pay-accounts");
  const { snippeReconcileEnabled } = await import("@/lib/snippe-decision");
  const methods = payMethodsFrom(data);
  return {
    onlinePayment: await onlinePaymentsOn(),
    snippePayNow: snippeReconcileEnabled(process.env) && (methods.mpesa || methods.airtel),
    collectionAddress: data?.collection_address || data?.location || "Mbeya, Tanzania",
    pay: payAccountsFrom(data),
    methods: payMethodsFrom(data),
  };
});

export const createCheckout = createServerFn({ method: "POST" })
  .middleware([optionalSupabaseAuth])
  .inputValidator((d) => CheckoutInput.parse(d))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { guardPublicForm } = await import("@/lib/abuse.server");
    const { publicFormOutcome } = await import("@/lib/form-timing");
    const outcome = publicFormOutcome(data.company_website, data.started_at, Date.now());
    if (outcome === "silent") {
      console.warn("honeypot checkout");
      return {
        orderNumber: "GK-0000",
        trackingToken: null,
        paymentId: null,
        paymentError: null,
        onlinePayment: false,
        subtotal: 0,
        deliveryFeeStatus: "free" as const,
        total: 0,
        advancePercent: 0,
        advanceRequired: 0,
        amount: 0,
        deliveryLocation: "",
        itemSummary: "",
        quantity: 0,
      };
    }
    if (outcome === "slow") throw new Error("Please wait a few minutes and try again.");
    await guardPublicForm(supabaseAdmin, {
      form: "checkout",
      phone: data.phone,
      companyWebsite: data.company_website,
      turnstileToken: data.turnstile_token,
    });

    const { isMissingSchema } = await import("@/lib/db-compat");
    if (data.client_request_id) {
      const found = await supabaseAdmin
        .from("orders")
        .select("id,order_number,tracking_token,subtotal_amount,total_amount,advance_percent,advance_required,delivery_fee_status,delivery_location")
        .eq("client_request_id", data.client_request_id)
        .maybeSingle();
      if (found.data && existingOrderForRequest(found.data.id)) {
        const payment = await supabaseAdmin
          .from("payments")
          .select("id")
          .eq("order_id", found.data.id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        return {
          orderNumber: found.data.order_number,
          trackingToken: found.data.tracking_token || null,
          paymentId: payment.data?.id ?? null,
          paymentError: null,
          onlinePayment: Boolean(payment.data?.id),
          subtotal: Number(found.data.subtotal_amount ?? found.data.total_amount),
          deliveryFeeStatus: found.data.delivery_fee_status,
          total: Number(found.data.total_amount),
          advancePercent: found.data.advance_percent,
          advanceRequired: Number(found.data.advance_required),
          amount: Number(found.data.advance_required),
          deliveryLocation: found.data.delivery_location,
          itemSummary: "",
          quantity: 0,
        };
      }
      if (found.error && !isMissingSchema(found.error)) throw new Error(found.error.message);
    }
    const { notify } = await import("@/lib/notify.server");
    const { composeDeliveryLocation, deliveryFeeStatusFor, orderTotal } = await import("@/lib/delivery");

    const ids = [...new Set(data.items.map((i) => i.product_id))];
    const { data: products, error: pErr } = await supabaseAdmin.from("products").select("*").in("id", ids);
    if (pErr) throw new Error("Could not load products");
    const byId = new Map((products ?? []).map((p) => [p.id, p]));

    const lines = data.items.map((item) => {
      const product = byId.get(item.product_id);
      if (!product) throw new Error("A product in your cart is no longer available");
      if (!product.is_available || (product.status ?? "active") !== "active") {
        throw new Error(`${product.name} is not available to order right now. Remove it from your cart to continue.`);
      }
      const materials = parseOptionList(product.material);
      const dimensions = parseOptionList(product.dimensions);
      const colors = product.available_colors.map((c) => parseCatalogColor(c).label);
      if (materials.length && !materials.includes(item.material)) throw new Error(`Choose a material for ${product.name}`);
      if (dimensions.length && !dimensions.includes(item.size)) throw new Error(`Choose a size for ${product.name}`);
      if (colors.length && !colors.includes(item.color)) throw new Error(`Choose a colour for ${product.name}`);
      const unitPrice = selectedOptionPrice(product, item.material, item.size);
      if (unitPrice == null || unitPrice <= 0) throw new Error(`${product.name} has no price for that choice`);
      return { ...item, product, unitPrice };
    });

    const subtotal = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
    const itemCount = lines.reduce((sum, l) => sum + l.quantity, 0);
    const { data: settingsRow } = await supabaseAdmin.from("site_settings").select("*").eq("id", 1).maybeSingle();
    const { payMethodsFrom } = await import("@/lib/pay-accounts");
    const methods = payMethodsFrom(settingsRow);
    const channelOpen = data.payment_method === "bank" ? methods.nmb : data.payment_method === "mobile" ? methods.mpesa || methods.airtel : true;
    const anyOpen = methods.mpesa || methods.airtel || methods.nmb;
    if (!channelOpen && anyOpen) throw new Error("That payment method is not available. Choose another way to pay.");
    const { percent } = advanceTierFor({ total: subtotal, itemCount }, advanceSettingsFrom(settingsRow));
    const advanceRequired = advanceAmount(subtotal, percent);
    const first = lines[0];

    // Delivery fee: confirmed by GK Furnish after the order, unless collection or every item ships free.
    const method = data.fulfilment_method;
    const deliveryFeeStatus = deliveryFeeStatusFor(method, lines.map((l) => l.product), method === "delivery" ? data.region : undefined);
    const deliveryFee = deliveryFeeStatus === "free" ? 0 : null;
    const total = orderTotal(subtotal, deliveryFee);
    const collectionLabel = `Collection from GK Furnish (${settingsRow?.collection_address || settingsRow?.location || "Mbeya"})`;
    const deliveryLocation =
      (method === "delivery" && data.region && data.address_line
        ? composeDeliveryLocation({ method, region: data.region, district: data.district ?? "", area: data.address_line })
        : method === "collection"
          ? collectionLabel
          : data.delivery_location) || collectionLabel;
    const paymentPhone = data.payment_phone || data.phone;

    const baseOrder = {
      user_id: context.userId,
      customer_name: data.customer_name,
      phone: data.phone,
      email: data.email || context.email || null,
      preferred_color: first?.color || null,
      preferred_size: first?.size || null,
      delivery_location: deliveryLocation,
      needed_by: data.needed_by || null,
      notes: composeOrderNotes({ material: lines.length === 1 ? first?.material : "", neededBy: data.needed_by, notes: data.notes }),
      payment_kind: data.payment_choice,
      payment_status: "unpaid",
      payment_phone: paymentPhone,
      total_amount: total,
      advance_percent: percent,
      advance_required: advanceRequired,
      amount_due: total,
      amount_paid: 0,
    };
    const stamp = policyAcceptanceStamp(policySettingsFrom(settingsRow).policyVersion, new Date());
    const fullOrder = {
      ...baseOrder,
      ...stamp,
      ...(data.client_request_id ? { client_request_id: data.client_request_id } : {}),
      fulfilment_method: method,
      region: method === "delivery" ? data.region || null : null,
      district: method === "delivery" ? data.district || null : null,
      address_line: method === "delivery" ? data.address_line || null : null,
      subtotal_amount: subtotal,
      delivery_fee: deliveryFee,
      delivery_fee_status: deliveryFeeStatus,
    };

    let schemaReady = true;
    let inserted = await supabaseAdmin.from("orders").insert(fullOrder).select("id,order_number,tracking_token").single();
    if (inserted.error?.code === "23505" && data.client_request_id) {
      const again = await supabaseAdmin
        .from("orders")
        .select("id,order_number,tracking_token")
        .eq("client_request_id", data.client_request_id)
        .maybeSingle();
      if (again.data) {
        return {
          orderNumber: again.data.order_number,
          trackingToken: again.data.tracking_token || null,
          paymentId: null,
          paymentError: null,
          onlinePayment: false,
          subtotal: 0,
          deliveryFeeStatus: "free",
          total: 0,
          advancePercent: 0,
          advanceRequired: 0,
          amount: 0,
          deliveryLocation: "",
          itemSummary: "",
          quantity: 0,
        };
      }
    }
    if (
      inserted.error &&
      isMissingSchema(inserted.error) &&
      (inserted.error.message ?? "").includes("client_request_id")
    ) {
      const { client_request_id: _ignored, ...withoutKey } = fullOrder;
      inserted = await supabaseAdmin.from("orders").insert(withoutKey).select("id,order_number,tracking_token").single();
    }
    if (
      inserted.error &&
      isMissingSchema(inserted.error) &&
      /policy_version|policy_accepted_at/.test(inserted.error.message ?? "")
    ) {
      const { policy_version: _version, policy_accepted_at: _accepted, ...withoutStamp } = fullOrder;
      inserted = await supabaseAdmin.from("orders").insert(withoutStamp).select("id,order_number,tracking_token").single();
    }
    if (inserted.error && isMissingSchema(inserted.error)) {
      // Migration 0007 not run yet: save the order the old way.
      schemaReady = false;
      const legacy = await supabaseAdmin.from("orders").insert(baseOrder).select("id,order_number").single();
      inserted = { ...legacy, data: legacy.data ? { ...legacy.data, tracking_token: "" } : null } as typeof inserted;
    }
    const order = inserted.data;
    if (inserted.error || !order) throw new Error("Could not save order");

    const itemRows = lines.map((l) => ({
      order_id: order.id,
      product_id: l.product.id,
      product_name: l.product.name,
      quantity: l.quantity,
      unit_price: l.unitPrice,
      material: l.material || null,
      size: l.size || null,
      color: l.color || null,
    }));
    let itemsResult = schemaReady
      ? await supabaseAdmin.from("order_items").insert(
          itemRows.map((row, i) => {
            const product = lines[i]!.product;
            return {
              ...row,
              sku: product.sku ?? null,
              snapshot: {
                sku: product.sku ?? null,
                name: product.name,
                unit_price: row.unit_price,
                material: row.material,
                size: row.size,
                color: row.color,
                source_type: product.source_type ?? "in_house",
                finish: product.finish ?? null,
                free_delivery: product.free_delivery ?? false,
                free_delivery_region: product.free_delivery_region ?? null,
                free_delivery_regions: product.free_delivery_regions ?? [],
                free_delivery_country: product.free_delivery_country ?? false,
              },
            };
          }),
        )
      : await supabaseAdmin.from("order_items").insert(itemRows);
    if (itemsResult.error && isMissingSchema(itemsResult.error)) {
      itemsResult = await supabaseAdmin.from("order_items").insert(itemRows);
    }
    if (itemsResult.error) {
      await supabaseAdmin.from("orders").delete().eq("id", order.id);
      throw new Error("Could not save order items");
    }

    const deliveryNote =
      deliveryFeeStatus === "free"
        ? method === "collection"
          ? " Collection (free)."
          : " Free delivery."
        : " Delivery fee to be confirmed.";
    const { noteOrderHistory } = await import("@/lib/ops/order-history.server");
    await noteOrderHistory(supabaseAdmin, {
      orderId: order.id,
      status: "pending",
      note: `Customer confirmed the design and specifications at checkout. Advance ${percent}% = ${advanceRequired.toLocaleString("en-US")} TZS.${deliveryNote}`,
      actor: "Customer",
      statusChanged: true,
    });

    if (context.userId) {
      await supabaseAdmin.from("cart_items").delete().eq("user_id", context.userId);
      if (data.save_address && method === "delivery" && data.region && data.address_line) {
        const { count } = await supabaseAdmin
          .from("customer_addresses")
          .select("id", { count: "exact", head: true })
          .eq("user_id", context.userId);
        await supabaseAdmin.from("customer_addresses").insert({
          user_id: context.userId,
          full_name: data.customer_name,
          phone: data.phone,
          region: data.region,
          district: data.district || null,
          address_line: data.address_line,
          is_default: !count,
        });
      }
    }

    const trackingToken = order.tracking_token || null;
    const dueNow = data.payment_choice === "full" ? total : advanceRequired;
    const amount = chargeNow(dueNow, total);
    let paymentId: string | null = null;
    let paymentError: string | null = null;
    const { palmPaymentsSelected } = await import("@/lib/order-payments.server");
    const { snippeReconcileEnabled } = await import("@/lib/snippe-decision");
    const promptReady = palmPaymentsSelected() || snippeReconcileEnabled(process.env);
    // The network comes from the number; customers no longer choose it.
    const wallet = resolveWallet(paymentPhone, data.wallet);
    if (data.payment_method === "mobile" && promptReady) {
      try {
        const { startMobilePayment } = await import("@/lib/order-payments.server");
        const purpose = data.payment_choice === "full" ? "full" : "advance";
        paymentId = await startMobilePayment(supabaseAdmin, {
          orderId: order.id,
          orderNumber: order.order_number,
          purpose,
          amount,
          balance: total,
          phone: paymentPhone,
          customerName: data.customer_name,
          email: baseOrder.email,
          wallet,
        });
      } catch (err) {
        const failed = orderAfterPromptFailure(
          order.order_number,
          err instanceof Error ? err.message : "We could not send the payment prompt.",
        );
        paymentError = failed.paymentError;
      }
    }
    const channel = !anyOpen
      ? "the method GK Furnish confirms with you"
      : data.payment_method === "bank"
        ? "bank"
        : "mobile money";
    const { sendAdminNotification, sendCustomerEmail, orderTrackingLink } = await import("@/lib/mailjet.server");
    const who = data.customer_name.trim().split(/\s+/)[0];
    await sendCustomerEmail({
      email: baseOrder.email,
      name: data.customer_name,
      subject: who && who.length > 1 ? `${who}, your order ${order.order_number} is placed` : `Your order ${order.order_number} is placed`,
      preview: paymentId
        ? `Approve the ${formatAmount(dueNow)} prompt on your phone so we can start.`
        : `Pay ${formatAmount(dueNow)} and send the screenshot so we can start.`,
      headline: "One payment lets us start",
      paragraphs: [
        `Order ${order.order_number} is saved. You chose a piece made in our Mbeya workshop.`,
        paymentId
          ? `A ${formatAmount(amount)} prompt is on the phone you entered. Enter your PIN there. The order stays unpaid until the network accepts it.`
          : `Pay by ${channel} using the numbers on your order page, then send a screenshot and the name of the person who sent the money.`,
        "We confirm that payment before production starts. You get a receipt, and the balance is cleared before we hand the piece over.",
        deliveryFeeStatus === "pending" ? "We'll confirm the delivery fee with you before the piece leaves the workshop. Collecting it yourself is free." : "",
      ],
      highlight: {
        label: data.payment_choice === "full" ? "Pay in full now" : "Advance to pay now",
        value: formatAmount(dueNow),
      },
      link: orderTrackingLink(trackingToken),
      linkLabel: "Open your order and pay",
    });
    await Promise.all([
      notify({
        audience: "customer",
        userId: context.userId,
        type: "order_received",
        title: `Order ${order.order_number} received`,
        body:
          deliveryFeeStatus === "pending"
            ? "We will confirm your order and the delivery fee with you shortly."
            : "We will confirm your order with you shortly.",
        link: `/account/orders/${order.order_number}`,
        entity: "order",
        entityId: order.id,
      }),
      notify({
        audience: "staff",
        type: "order_new",
        title: `New order ${order.order_number}`,
        body: `${data.customer_name} · ${subtotal.toLocaleString("en-US")} TZS${deliveryFeeStatus === "pending" ? " · delivery fee to confirm" : ""}`,
        link: "/admin/orders",
        entity: "order",
        entityId: order.id,
      }),
      sendAdminNotification({
        subject: `New order ${order.order_number}`,
        headline: "A customer placed an order",
        paragraphs: [`Order ${order.order_number} was placed through the storefront.`],
        facts: [
          { label: "Customer", value: data.customer_name },
          { label: "Phone", value: data.phone },
          { label: "Email", value: baseOrder.email || "Not provided" },
          {
            label: "Items",
            value: lines.map((line) => `${line.product.name} × ${line.quantity}`).join(", "),
          },
          { label: "Total", value: formatAmount(total) },
          { label: "Due now", value: formatAmount(dueNow) },
          { label: "Payment method", value: data.payment_method },
          { label: "Delivery", value: deliveryLocation },
        ],
        link: `${SITE.url}/admin/orders`,
        linkLabel: "View orders",
      }),
    ]);

    await noteOrderHistory(supabaseAdmin, {
      orderId: order.id,
      status: "pending",
      note: paymentId
        ? `Order placed. A mobile-money prompt for ${amount.toLocaleString("en-US")} TZS was sent. The order stays unpaid until the customer approves it.`
        : `Order placed. The customer pays by ${channel}, then submits a screenshot and the sender's name. The order stays unpaid until GK furnish confirms it.`,
      actor: "Customer",
      statusChanged: false,
    });

    return {
      orderNumber: order.order_number,
      trackingToken,
      paymentId,
      paymentError,
      onlinePayment: Boolean(paymentId),
      subtotal,
      deliveryFeeStatus,
      total,
      advancePercent: percent,
      advanceRequired,
      amount,
      deliveryLocation,
      itemSummary: lines.map((l) => `${l.product.name} × ${l.quantity}`).join(", "),
      quantity: itemCount,
    };
  });

/** Public status of one payment. The payment id is a random uuid, so it works as a private link. */
export const getPaymentStatus = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({ paymentId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { reconcilePayment, reconcilePalmPayment } = await import("@/lib/order-payments.server");
    const { readPalmMeta } = await import("@/lib/palmpesa.server");
    const load = () =>
      supabaseAdmin
        .from("payments")
        .select(
          "id,amount,status,purpose,phone,provider,receipt_number,snippe_reference,metadata,created_at,updated_at,order_id,orders(order_number,tracking_token,customer_name,phone,email,delivery_location,total_amount,amount_paid,advance_percent,advance_required,status,created_at,order_items(product_name,quantity,unit_price,material,size,color))",
        )
        .eq("id", data.paymentId)
        .maybeSingle();
    let { data: payment } = await load();
    if (!payment) throw new Error("Payment not found");

    const ageMs = Date.now() - new Date(payment.created_at).getTime();
    const palm = readPalmMeta(payment.metadata);
    const palmOpen = palm.source === "palmpesa" && (payment.status === "pending" || payment.status === "expired");
    if (ageMs > 3_000 && (palmOpen || (payment.status === "pending" && payment.snippe_reference))) {
      if (palm.source === "palmpesa") await reconcilePalmPayment(supabaseAdmin, payment.id);
      else if (payment.snippe_reference) await reconcilePayment(supabaseAdmin, payment.id, payment.snippe_reference);
      ({ data: payment } = await load());
      if (!payment) throw new Error("Payment not found");
    }
    const { PROMPT_WINDOW_MS, promptWindowClosed } = await import("@/lib/prompt-window");
    const prompted = Boolean(payment.snippe_reference) || readPalmMeta(payment.metadata).source === "palmpesa";
    if (
      prompted &&
      payment.status === "pending" &&
      promptWindowClosed(payment.created_at, Date.now())
    ) {
      const { expireUnconfirmedPrompt } = await import("@/lib/order-payments.server");
      await expireUnconfirmedPrompt(supabaseAdmin, payment.id);
      ({ data: payment } = await load());
      if (!payment) throw new Error("Payment not found");
    }

    const order = payment.orders as {
      order_number: string;
      tracking_token: string | null;
      customer_name: string;
      phone: string;
      email: string | null;
      delivery_location: string;
      total_amount: number;
      amount_paid: number;
      advance_percent: number;
      advance_required: number;
      status: string;
      created_at: string;
      order_items: { product_name: string; quantity: number; unit_price: number; material: string | null; size: string | null; color: string | null }[];
    } | null;
    if (!order) throw new Error("Order not found");
    const masked = payment.phone ? `${payment.phone.slice(0, 5)}••••${payment.phone.slice(-3)}` : "";
    const palmMeta = readPalmMeta(payment.metadata);
    const phonePrompt = Boolean(payment.snippe_reference) || palmMeta.source === "palmpesa";
    return {
      id: payment.id,
      status: payment.status as "pending" | "completed" | "failed" | "expired",
      ...(phonePrompt
        ? {
            expiresAt: new Date(
              new Date(payment.created_at).getTime() + PROMPT_WINDOW_MS,
            ).toISOString(),
          }
        : {}),
      amount: Number(payment.amount),
      purpose: payment.purpose,
      phone: masked,
      provider: payment.provider,
      channel: palmMeta.channel || null,
      failureReason: palmMeta.failureReason || null,
      reference: payment.receipt_number || palmMeta.reference || palmMeta.providerOrderId || null,
      canResend: payment.status === "pending" && Boolean(payment.snippe_reference) && palmMeta.source !== "palmpesa",
      wallet: walletById(palmMeta.wallet)?.label ?? palmMeta.method ?? null,
      receiptNumber: payment.receipt_number,
      paidAt: payment.updated_at,
      order: {
        number: order.order_number,
        trackingToken: order.tracking_token,
        customerName: order.customer_name,
        phone: order.phone,
        email: order.email,
        location: order.delivery_location,
        total: Number(order.total_amount),
        paid: Number(order.amount_paid),
        balance: balanceDue(Number(order.total_amount), Number(order.amount_paid)),
        advancePercent: order.advance_percent,
        advanceRequired: Number(order.advance_required),
        status: order.status,
        createdAt: order.created_at,
        items: order.order_items.map((i) => ({ ...i, unit_price: Number(i.unit_price) })),
      },
    };
  });

export const resendPaymentPrompt = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ paymentId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { resendPrompt } = await import("@/lib/order-payments.server");
    const { readPalmMeta } = await import("@/lib/palmpesa.server");
    const { data: payment } = await supabaseAdmin
      .from("payments")
      .select("status,snippe_reference,metadata")
      .eq("id", data.paymentId)
      .maybeSingle();
    if (readPalmMeta(payment?.metadata).source === "palmpesa") {
      throw new Error("Check your phone for the prompt. If it has expired, start the payment again.");
    }
    if (!payment?.snippe_reference || payment.status !== "pending") throw new Error("This payment cannot be resent");
    await resendPrompt(payment.snippe_reference);
    return { ok: true };
  });

/** Stop a payment that is still unconfirmed. Confirmed money is left as it is. */
export const cancelCustomerPayment = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ paymentId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { cancelUnconfirmedPayment } = await import("@/lib/order-payments.server");
    const outcome = await cancelUnconfirmedPayment(supabaseAdmin, data.paymentId);
    return { outcome };
  });

/**
 * Start a new mobile money payment for an order: the rest of the advance, or everything left.
 * Allowed for the order's owner, or for anyone holding one of the order's payment links.
 */
export const startOrderPayment = createServerFn({ method: "POST" })
  .middleware([optionalSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        paymentId: z.string().uuid().optional(),
        orderNumber: z.string().trim().max(40).optional(),
        trackingToken: z.string().uuid().optional(),
        kind: z.enum(["advance", "full"]),
        wallet: z.enum(["mpesa", "airtel", "yas", "halopesa"]).optional(),
        phone,
      })
      .refine((d) => d.paymentId || d.orderNumber || d.trackingToken, "Order not found")
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    if (!(await onlinePaymentsOn())) {
      throw new Error("Open your order link, pay the number shown, and send the transaction ID. GK furnish confirms it before the order is paid.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { canPayOrder } = await import("@/lib/palmpesa");
    const { startMobilePayment } = await import("@/lib/order-payments.server");

    let orderId: string | null = null;
    let viaPrivateLink = false;
    if (data.trackingToken) {
      const { data: byToken } = await supabaseAdmin.from("orders").select("id").eq("tracking_token", data.trackingToken).maybeSingle();
      orderId = byToken?.id ?? null;
      viaPrivateLink = Boolean(orderId);
    } else if (data.paymentId) {
      const { data: link } = await supabaseAdmin.from("payments").select("order_id").eq("id", data.paymentId).maybeSingle();
      orderId = link?.order_id ?? null;
      viaPrivateLink = Boolean(orderId);
    } else if (data.orderNumber && context.userId) {
      const { data: own } = await supabaseAdmin
        .from("orders")
        .select("id,user_id")
        .eq("order_number", data.orderNumber)
        .eq("user_id", context.userId)
        .maybeSingle();
      orderId = own?.id ?? null;
    }
    if (!orderId) throw new Error("Order not found");

    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("id,user_id,order_number,customer_name,email,status,total_amount,amount_paid,advance_required")
      .eq("id", orderId)
      .single();
    if (
      !canPayOrder({
        userId: context.userId,
        orderUserId: order?.user_id ?? null,
        hasPaymentLink: viaPrivateLink,
      })
    ) {
      throw new Error("Order not found");
    }
    if (!order || order.status === "cancelled") throw new Error("This order cannot be paid");
    const { count: pending } = await supabaseAdmin
      .from("payments")
      .select("id", { count: "exact", head: true })
      .eq("order_id", orderId)
      .eq("status", "pending")
      .gt("created_at", new Date(Date.now() - 5 * 60_000).toISOString());
    if (pending) throw new Error("A payment prompt is already waiting. Check your phone or try again in a few minutes.");

    const total = Number(order.total_amount);
    const paid = Number(order.amount_paid);
    const left = balanceDue(total, paid);
    if (left <= 0) throw new Error("This order is already paid in full");
    const advanceLeft = Math.max(0, Number(order.advance_required) - paid);
    const wantsFull = data.kind === "full" || advanceLeft <= 0;
    const amount = chargeNow(wantsFull ? left : advanceLeft, left);
    const purpose = paid <= 0 && wantsFull ? "full" : advanceLeft > 0 && !wantsFull ? "advance" : "balance";

    const paymentId = await startMobilePayment(supabaseAdmin, {
      orderId: order.id,
      orderNumber: order.order_number,
      purpose,
      amount,
      balance: left,
      phone: data.phone,
      customerName: order.customer_name,
      email: order.email,
      wallet: resolveWallet(data.phone, data.wallet),
    });
    return { paymentId };
  });

const PROOF_METHODS = {
  mpesa: "M-Pesa Lipa",
  airtel: "Airtel Money",
  bank: "NMB",
} as const;

/** Customer says they paid. The money is added only after the owner confirms. */
export const submitPaymentProof = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z.object({
      token: z.string().uuid(),
      method: z.enum(["mpesa", "airtel", "bank"]),
      amount: z.number().int().positive(),
      senderName: z.string().trim().min(2).max(120),
      screenshot: z.object({
        name: z.string().max(200),
        type: z.enum(["image/jpeg", "image/png", "image/webp"]),
        base64: z.string().min(32).max(7_000_000),
      }),
    }).parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { balanceDue } = await import("@/lib/payment-policy");
    const { payMethodsFrom } = await import("@/lib/pay-accounts");
    const { data: settingsRow } = await supabaseAdmin.from("site_settings").select("*").eq("id", 1).maybeSingle();
    const methods = payMethodsFrom(settingsRow);
    const methodOn = data.method === "bank" ? methods.nmb : data.method === "airtel" ? methods.airtel : methods.mpesa;
    if (!methodOn) throw new Error("That payment method is not available.");
    const methodLabel = PROOF_METHODS[data.method];

    const { data: order, error } = await supabaseAdmin
      .from("orders")
      .select("id,order_number,total_amount,amount_paid,advance_required,phone,status")
      .eq("tracking_token", data.token)
      .maybeSingle();
    if (error || !order) throw new Error("Order not found");
    if (order.status === "cancelled") throw new Error("This order is cancelled");
    const left = balanceDue(Number(order.total_amount), Number(order.amount_paid));
    if (data.amount > left) throw new Error("That amount is more than the balance still due.");

    const { data: existing } = await supabaseAdmin.from("payments").select("id,status").eq("order_id", order.id);
    const submitted = (existing ?? []).filter((row) => row.status === "pending");
    if (submitted.length >= 3) throw new Error("This order already has payments waiting to be confirmed.");

    const ext = data.screenshot.type === "image/png" ? "png" : data.screenshot.type === "image/webp" ? "webp" : "jpg";
    const path = `payment-proofs/${crypto.randomUUID()}.${ext}`;
    const bytes = Uint8Array.from(atob(data.screenshot.base64), (c) => c.charCodeAt(0));
    if (bytes.byteLength > 5_000_000) throw new Error("The screenshot must be under 5MB.");
    const { error: upErr } = await supabaseAdmin.storage
      .from("product-images")
      .upload(path, bytes, { contentType: data.screenshot.type, upsert: false });
    if (upErr) throw new Error("Could not save the screenshot.");
    const proofUrl = supabaseAdmin.storage.from("product-images").getPublicUrl(path).data.publicUrl;

    const paid = Number(order.amount_paid);
    const advanceLeft = Math.max(0, Number(order.advance_required) - paid);
    const purpose = data.amount >= left && paid <= 0 ? "full" : advanceLeft > 0 && data.amount <= advanceLeft ? "advance" : "balance";
    const paymentKind = purpose === "full" ? "full" : "advance";
    const { error: insertError } = await supabaseAdmin.from("payments").insert({
      order_id: order.id,
      payment_kind: paymentKind,
      purpose,
      amount: data.amount,
      phone: order.phone,
      provider: methodLabel,
      status: "pending",
      metadata: { source: "manual", method: methodLabel, sender_name: data.senderName, proof_url: proofUrl },
    });
    if (insertError) {
      await supabaseAdmin.storage.from("product-images").remove([path]);
      throw new Error(insertError.message);
    }
    await supabaseAdmin.from("orders").update({ payment_status: "pending" }).eq("id", order.id);
    const { sendAdminNotification } = await import("@/lib/mailjet.server");
    await sendAdminNotification({
      subject: `Payment proof submitted for order ${order.order_number}`,
      headline: "A customer submitted payment proof",
      paragraphs: [
        `The customer reported paying for order ${order.order_number}. This payment is not confirmed until it is reviewed.`,
      ],
      facts: [
        { label: "Customer phone", value: order.phone },
        { label: "Amount claimed", value: formatAmount(data.amount) },
        { label: "Payment method", value: methodLabel },
        { label: "Sender name", value: data.senderName },
      ],
      link: `${SITE.url}/admin/payments`,
      linkLabel: "Review payment proof",
    });
    return { ok: true as const };
  });
