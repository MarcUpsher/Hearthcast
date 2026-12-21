import {
  SpendingCaptureRequest,
  SpendingPromotion,
  SpendingRecord,
  SpendingReplacementRequest,
} from "./models";
import {
  decimalAmount,
  localToday,
  minorAmount,
  safeAmount,
  validSpendingDate,
} from "./amounts";

export interface CaptureLineDraft {
  kind: "item" | "category" | "cost";
  key: string;
  itemId: string;
  categoryId: string;
  quantity: string;
  unitPrice: string;
  amount: string;
  description: string;
  reference: string;
  promotion: SpendingPromotion;
  autoAmount: boolean;
  priceTouched: boolean;
  receiptDescription: string;
  notes: string;
  unitKey: string;
  unitLabel: string;
}

export interface CaptureDiscountDraft {
  key: string;
  categoryId: string;
  amount: string;
  description: string;
}

export interface CaptureEditOperation {
  kind: "header" | "line" | "discounts" | "replace";
  line?: CaptureLineDraft;
}

export function newCaptureLine(
  kind: CaptureLineDraft["kind"] = "item",
): CaptureLineDraft {
  return {
    kind,
    key: crypto.randomUUID(),
    itemId: "",
    categoryId: "",
    quantity: "",
    unitPrice: "",
    amount: "",
    description: "",
    reference: "",
    promotion: "Unknown",
    autoAmount: true,
    priceTouched: false,
    receiptDescription: "",
    notes: "",
    unitKey: "",
    unitLabel: "",
  };
}

export function blankCaptureDraft() {
  return {
    date: localToday(),
    merchantId: "",
    currencyCode: "GBP",
    receiptTotal: "",
    reference: "",
    notes: "",
    discounts: [] as CaptureDiscountDraft[],
    lines: [newCaptureLine()],
  };
}

export type CaptureDraft = ReturnType<typeof blankCaptureDraft>;

export function draftFromSpendingRecord(record: SpendingRecord): CaptureDraft {
  return {
    date: record.spendingDate,
    merchantId: record.merchantId,
    currencyCode: record.currencyCode,
    receiptTotal:
      record.receiptTotal === null ? "" : String(record.receiptTotal),
    reference: record.externalReference ?? "",
    notes: record.notes ?? "",
    discounts: (record.discounts ?? []).map((discount) => ({
      key: discount.id,
      categoryId: discount.expenseCategoryId,
      amount: String(discount.amount),
      description: discount.description ?? "",
    })),
    lines: record.lines.map((line) => ({
      ...newCaptureLine(
        line.isAdditionalCost
          ? "cost"
          : line.spendingItemId
            ? "item"
            : "category",
      ),
      key: line.id,
      itemId: line.spendingItemId ?? "",
      categoryId: line.expenseCategoryId,
      quantity: line.quantity === null ? "" : String(line.quantity),
      unitPrice: line.unitPrice === null ? "" : String(line.unitPrice),
      amount: String(line.netAmount),
      description: line.description ?? "",
      reference: line.merchantItemReference ?? "",
      promotion: line.promotionStatus,
      receiptDescription: line.receiptDescription ?? "",
      notes: line.notes ?? "",
      unitKey: line.unitKey ?? "",
      unitLabel: line.unitLabel ?? "",
      autoAmount: false,
      priceTouched: true,
    })),
  };
}

export function computeLineTotal(
  lines: CaptureLineDraft[],
  places: number | null,
): string {
  if (places === null) return "";
  let total = 0n;
  for (const line of lines) {
    const value = minorAmount(line.amount, places);
    if (value === null) return "";
    total += value;
  }
  return decimalAmount(total, places);
}

export function computeDiscountTotal(
  discounts: CaptureDiscountDraft[],
  places: number | null,
): string {
  if (places === null) return "";
  let total = 0n;
  for (const discount of discounts) {
    const value = minorAmount(discount.amount, places);
    if (value === null) return "";
    total += value;
  }
  return decimalAmount(total, places);
}

export function computeNetTotal(
  lines: CaptureLineDraft[],
  discounts: CaptureDiscountDraft[],
  places: number | null,
): string {
  const gross = computeLineTotal(lines, places);
  const discountTotal = computeDiscountTotal(discounts, places);
  if (places === null || !gross || !discountTotal) return "";
  const net = minorAmount(gross, places)! - minorAmount(discountTotal, places)!;
  return net < 0n ? "" : decimalAmount(net, places);
}

export function areDiscountsValid(
  lines: CaptureLineDraft[],
  discounts: CaptureDiscountDraft[],
  places: number | null,
): boolean {
  if (places === null) return false;
  const remaining = new Map<string, bigint>();
  for (const line of lines)
    remaining.set(
      line.categoryId,
      (remaining.get(line.categoryId) ?? 0n) +
        (minorAmount(line.amount, places) ?? 0n),
    );
  for (const discount of discounts) {
    const value = safeAmount(discount.amount, places, 1e12);
    const amount = minorAmount(discount.amount, places);
    if (
      value === null ||
      value <= 0 ||
      amount === null ||
      !discount.categoryId ||
      !remaining.has(discount.categoryId)
    )
      return false;
    remaining.set(
      discount.categoryId,
      remaining.get(discount.categoryId)! - amount,
    );
  }
  return [...remaining.values()].every((value) => value >= 0n);
}

export function computeReceiptDifference(
  draft: CaptureDraft,
  places: number | null,
): string | null {
  const total = computeNetTotal(draft.lines, draft.discounts, places);
  if (places === null || !total || !draft.receiptTotal) return null;
  const receipt = minorAmount(draft.receiptTotal, places);
  return receipt === null
    ? null
    : decimalAmount(receipt - minorAmount(total, places)!, places);
}

export function isCaptureDraftValid(
  draft: CaptureDraft,
  places: number | null,
  isHistoricalAmountOnly: (line: CaptureLineDraft) => boolean,
): boolean {
  if (
    places === null ||
    !draft.merchantId ||
    !validSpendingDate(draft.date) ||
    !draft.lines.length
  )
    return false;
  if (draft.receiptTotal && safeAmount(draft.receiptTotal, places, 1e12) === null)
    return false;
  return (
    areDiscountsValid(draft.lines, draft.discounts, places) &&
    draft.lines.every(
      (line) =>
        (line.kind !== "cost" ||
          (!!line.description.trim() &&
            (safeAmount(line.amount, places, 1e12) ?? 0) > 0)) &&
        (line.kind !== "item" || !!line.itemId) &&
        !!line.categoryId &&
        safeAmount(line.amount, places, 1e12) !== null &&
        (!(
          line.quantity ||
          line.unitPrice ||
          (line.kind === "item" && !isHistoricalAmountOnly(line))
        ) ||
          (Number(line.quantity) > 0 &&
            safeAmount(line.quantity, 6, 1e6) !== null &&
            safeAmount(line.unitPrice, 6, 1e9) !== null)),
    )
  );
}

function canonicalAmount(value: string): string {
  if (!/^\d+(?:\.\d+)?$/.test(value)) return value;
  const [whole, fraction = ""] = value.split(".");
  const digits = fraction.replace(/0+$/, "");
  return String(BigInt(whole)) + (digits ? "." + digits : "");
}

function persistedCaptureLine(line: CaptureLineDraft) {
  const { autoAmount: _auto, priceTouched: _price, ...values } = line;
  return {
    ...values,
    quantity: canonicalAmount(line.quantity),
    unitPrice: canonicalAmount(line.unitPrice),
    amount: canonicalAmount(line.amount),
    description: line.description.trim(),
    reference: line.reference.trim(),
    receiptDescription: line.receiptDescription.trim(),
    notes: line.notes.trim(),
  };
}

export function persistedCaptureValues(draft: CaptureDraft) {
  return {
    ...draft,
    receiptTotal: canonicalAmount(draft.receiptTotal),
    reference: draft.reference.trim(),
    notes: draft.notes.trim(),
    lines: draft.lines.map(persistedCaptureLine),
    discounts: draft.discounts.map((discount) => ({
      categoryId: discount.categoryId,
      amount: canonicalAmount(discount.amount),
      description: discount.description.trim(),
    })),
  };
}

export function persistedCaptureFingerprint(draft: CaptureDraft): string {
  return JSON.stringify(persistedCaptureValues(draft));
}

export function detectCaptureEditOperation(
  original: CaptureDraft | null,
  draft: CaptureDraft,
): CaptureEditOperation {
  if (!original) return { kind: "replace" };
  const oldValues = persistedCaptureValues(original);
  const newValues = persistedCaptureValues(draft);
  const { discounts: oldDiscounts, ...oldRest } = oldValues;
  const { discounts: newDiscounts, ...newRest } = newValues;
  const sameDiscounts =
    JSON.stringify(oldDiscounts) === JSON.stringify(newDiscounts);
  if (!sameDiscounts && JSON.stringify(oldRest) === JSON.stringify(newRest))
    return { kind: "discounts" };
  if (
    sameDiscounts &&
    draft.merchantId === original.merchantId &&
    JSON.stringify(newValues.lines) === JSON.stringify(oldValues.lines)
  )
    return { kind: "header" };
  const { lines: _old, ...oldHeader } = oldValues;
  const { lines: _new, ...newHeader } = newValues;
  if (
    JSON.stringify(oldHeader) === JSON.stringify(newHeader) &&
    draft.lines.length === original.lines.length
  ) {
    const changed = draft.lines.filter(
      (line, index) =>
        JSON.stringify(persistedCaptureLine(line)) !==
        JSON.stringify(persistedCaptureLine(original.lines[index])),
    );
    if (changed.length === 1) {
      const line = changed[0];
      const old = original.lines.find((row) => row.key === line.key);
      if (
        old &&
        JSON.stringify(
          persistedCaptureLine({
            ...line,
            amount: old.amount,
            quantity: old.quantity,
            unitPrice: old.unitPrice,
            promotion: old.promotion,
            notes: old.notes,
          }),
        ) === JSON.stringify(persistedCaptureLine(old))
      )
        return { kind: "line", line };
    }
  }
  return { kind: "replace" };
}

export function buildCaptureRequest(
  draft: CaptureDraft,
  id: string,
  places: number,
  editing: boolean,
): SpendingCaptureRequest {
  return {
    id,
    merchantId: draft.merchantId,
    spendingDate: draft.date,
    currencyCode: draft.currencyCode,
    kind: "Payment",
    receiptTotal: draft.receiptTotal
      ? safeAmount(draft.receiptTotal, places, 1e12)!
      : null,
    externalReference: draft.reference.trim() || null,
    notes: draft.notes.trim() || null,
    ...(draft.discounts.length
      ? {
          discounts: draft.discounts.map((discount) => ({
            expenseCategoryId: discount.categoryId,
            amount: safeAmount(discount.amount, places, 1e12)!,
            description: discount.description.trim() || null,
          })),
        }
      : {}),
    lines: draft.lines.map((line) => ({
      ...(line.kind === "cost" ? { isAdditionalCost: true } : {}),
      expenseCategoryId: line.categoryId,
      netAmount: safeAmount(line.amount, places, 1e12)!,
      ...(line.itemId ? { spendingItemId: line.itemId } : {}),
      ...(line.quantity || line.unitPrice
        ? {
            quantity: safeAmount(line.quantity, 6, 1e6)!,
            unitPrice: safeAmount(line.unitPrice, 6, 1e9)!,
          }
        : {}),
      ...(editing
        ? {
            receiptDescription: line.receiptDescription.trim() || null,
            notes: line.notes.trim() || null,
            ...(!line.itemId
              ? {
                  unitKey: line.unitKey || null,
                  unitLabel: line.unitLabel || null,
                }
              : {}),
          }
        : {}),
      description: line.description.trim() || null,
      merchantItemReference: line.reference.trim() || null,
      promotionStatus: line.promotion,
    })),
  };
}

export function buildCaptureEditPayload(
  operation: CaptureEditOperation,
  record: SpendingRecord,
  request: SpendingCaptureRequest,
  originalDraft: CaptureDraft,
  draft: CaptureDraft,
  places: number,
): { suffix: string; body: unknown } {
  const header = {
    expectedRevision: record.revision,
    spendingDate: request.spendingDate,
    receiptTotal: request.receiptTotal,
    externalReference: request.externalReference,
    notes: request.notes,
  };
  if (operation.kind === "discounts") {
    return {
      suffix: "/discounts",
      body: {
        expectedRevision: record.revision,
        discounts: request.discounts ?? [],
      },
    };
  }
  if (operation.kind === "header") {
    return { suffix: "/header", body: header };
  }
  if (operation.kind === "line") {
    const line = operation.line!;
    return {
      suffix: `/lines/${line.key}`,
      body: {
        expectedRevision: record.revision,
        netAmount: safeAmount(line.amount, places, 1e12)!,
        quantity: line.quantity ? safeAmount(line.quantity, 6, 1e6)! : null,
        unitPrice: line.unitPrice ? safeAmount(line.unitPrice, 6, 1e9)! : null,
        promotionStatus: line.promotion,
        notes: line.notes.trim() || null,
      },
    };
  }
  const sameDiscounts =
    JSON.stringify(persistedCaptureValues(originalDraft).discounts) ===
    JSON.stringify(persistedCaptureValues(draft).discounts);
  const replacement: SpendingReplacementRequest = {
    ...header,
    merchantId: request.merchantId,
    lines: request.lines,
    ...(!sameDiscounts ? { discounts: request.discounts ?? [] } : {}),
  };
  return { suffix: "", body: replacement };
}
