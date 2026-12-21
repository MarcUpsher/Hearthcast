import { Component, DestroyRef, effect, inject, input, output, signal, untracked } from "@angular/core";
import { HttpErrorResponse } from "@angular/common/http";
import { FormsModule } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatAutocompleteModule } from "@angular/material/autocomplete";
import { MatDialog, MatDialogModule, MatDialogRef } from "@angular/material/dialog";
import { MatInputModule } from "@angular/material/input";
import { MatSelect, MatSelectModule } from "@angular/material/select";
import { firstValueFrom } from "rxjs";
import { SpendingApi } from "./spending-api";
import { message } from "../core/api-errors";
import { MoneyInput } from "../core/money";
import { Workspace } from "../core/workspace";
import {
  SpendingCaptureRequest,
  SpendingCurrency,
  SpendingItem,
  SpendingLastPrice,
  SpendingRecord,
  SpendingSetupEntry,
  SpendingUsualPrice,
} from "./models";
import { spendingDate, suggestedAmount, validSpendingDate } from "./amounts";
import { SpendingItemCreate, SpendingItemCreateData } from "./item-create";
import {
  CaptureDraft,
  CaptureLineDraft,
  areDiscountsValid,
  blankCaptureDraft,
  buildCaptureEditPayload,
  buildCaptureRequest,
  computeDiscountTotal,
  computeLineTotal,
  computeNetTotal,
  computeReceiptDifference,
  detectCaptureEditOperation,
  draftFromSpendingRecord,
  isCaptureDraftValid,
  newCaptureLine,
  persistedCaptureFingerprint,
} from "./capture-model";

export type { CaptureDiscountDraft, CaptureLineDraft } from "./capture-model";

@Component({
  selector: "app-spending-capture",
  imports: [FormsModule, MoneyInput, MatButtonModule, MatAutocompleteModule, MatDialogModule, MatInputModule, MatSelectModule],
  templateUrl: "capture.html",
  styleUrl: "capture.scss",
})
export class SpendingCapture {
  readonly showHeading = input(true);
  readonly categories = input<SpendingSetupEntry[]>([]);
  readonly merchants = input<SpendingSetupEntry[]>([]);
  readonly items = input<SpendingItem[]>([]);
  readonly currencies = input<SpendingCurrency[]>([]);
  readonly disabled = input(false);
  readonly record = input<SpendingRecord | null>(null);
  readonly saved = output<SpendingRecord>();
  readonly mutationUncertain = output<void>();
  readonly reloaded = output<SpendingRecord>();
  readonly cancelled = output<void>();
  readonly itemCreated = output<SpendingItem>();
  private readonly spendingApi = inject(SpendingApi);
  private readonly dialogs = inject(MatDialog);
  private readonly w = inject(Workspace);
  private home: string | null = null;
  private inputRecord: SpendingRecord | null | undefined;
  private generation = 0;
  private destroyed = false;
  private id: string | null = null;
  private baseline = "";
  private originalDraft: CaptureDraft | null = null;
  private priceVersions = new Map<string, number>();
  private deferredSuggestions = new Map<string, () => void>();
  private changedSelections = new Set<string>();
  readonly draft = signal(blankCaptureDraft());
  readonly formVersion = signal(0);
  readonly saving = signal(false);
  readonly checking = signal(false);
  readonly frozen = signal<SpendingCaptureRequest | null>(null);
  readonly error = signal("");
  readonly lastPrices = signal<Record<string, SpendingLastPrice | null>>({});
  readonly lastPriceStates = signal<Record<string, string>>({});
  readonly date = spendingDate;
  readonly priceStates = signal<Record<string, string>>({});
  readonly priceHints = signal<Record<string, string>>({});
  readonly editing = signal<SpendingRecord | null>(null);
  readonly editNeedsReload = signal(false);
  readonly itemEditor = signal<MatDialogRef<SpendingItemCreate, SpendingItem> | null>(null);
  readonly itemSearches = signal<Record<string, string>>({});
  readonly displayItem = (value: SpendingItem | string | null) =>
    typeof value === "string" ? value : value?.name ?? "";

  constructor() {
    effect(() => {
      const home = this.w.current()?.id ?? null;
      const record = this.record();
      untracked(() => {
        if (home === this.home && record === this.inputRecord) return;
        this.home = home;
        this.inputRecord = record;
        this.reset(record?.householdId === home ? record : null);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.generation++;
      this.itemEditor()?.close();
    });
    this.baseline = persistedCaptureFingerprint(this.draft());
  }

  private current(generation: number, home: string) {
    return !this.destroyed && generation === this.generation && this.w.current()?.id === home;
  }

  locked() {
    return this.saving() || this.checking() || !!this.frozen() || this.editNeedsReload() || !!this.itemEditor() || this.disabled();
  }

  entryLocked() {
    return this.locked() || !this.draft().merchantId;
  }

  busy() {
    return this.saving() || this.checking() || (this.itemEditor()?.componentInstance?.saving() ?? false);
  }

  minorUnits() {
    return this.editing()?.currencyMinorUnits ?? this.currencies().find(row => row.code === this.draft().currencyCode)?.minorUnits ?? null;
  }

  set(field: Exclude<keyof CaptureDraft, "lines" | "discounts">, value: string) {
    if (this.locked()) return;
    this.draft.update(draft => ({ ...draft, [field]: value }));
    this.error.set("");
    if (field === "merchantId" || field === "date") this.refreshPrices();
  }

  setCurrency(value: string, picker?: MatSelect) {
    if (this.locked() || this.editing()) {
      if (picker) picker.value = this.draft().currencyCode;
      return;
    }
    if (value === this.draft().currencyCode) return;
    if (
      this.draft().currencyCode &&
      (!!this.draft().receiptTotal ||
        this.draft().discounts.some(discount => !!discount.amount) ||
        this.draft().lines.some(line => !!line.amount || !!line.unitPrice)) &&
      !window.confirm("Changing currency keeps entered numbers without converting them. Continue?")
    ) {
      if (picker) picker.value = this.draft().currencyCode;
      return;
    }
    this.draft.update(draft => ({ ...draft, currencyCode: value }));
    this.refreshPrices();
  }

  private updateLine(key: string, update: (line: CaptureLineDraft) => CaptureLineDraft) {
    this.draft.update(draft => ({
      ...draft,
      lines: draft.lines.map(line => line.key === key ? update(line) : line),
    }));
  }

  line(key: string) { return this.draft().lines.find(line => line.key === key); }
  savedLine(key: string) { return this.editing()?.lines.find(line => line.id === key); }
  unitLabel(itemId: string) { return this.items().find(item => item.id === itemId)?.unitLabel ?? "units"; }

  itemText(line: CaptureLineDraft) {
    const saved = this.savedLine(line.key);
    return this.itemSearches()[line.key] ?? (saved?.spendingItemId === line.itemId ? saved.itemName : this.items().find(item => item.id === line.itemId)?.name) ?? "";
  }

  itemContext(line: CaptureLineDraft) {
    const saved = this.savedLine(line.key);
    const item = this.items().find(row => row.id === line.itemId);
    return saved?.spendingItemId === line.itemId && line.unitKey
      ? `${saved.itemCode} · ${saved.unitLabel}`
      : item ? `${item.code} · ${item.unitLabel}` : "";
  }

  matchingItems(line: CaptureLineDraft) {
    const search = this.itemText(line).trim().toLocaleLowerCase();
    return this.items()
      .filter(
        item =>
          (!line.categoryId || item.expenseCategoryId === line.categoryId) &&
          [item.name, item.code, item.unitLabel].some(value => value.toLocaleLowerCase().includes(search)),
      )
      .sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code));
  }

  searchItem(key: string, value: string | SpendingItem | null) {
    if (this.locked() || (value !== null && typeof value !== "string")) return;
    const line = this.line(key);
    if (!line || line.kind !== "item") return;
    this.itemSearches.update(searches => ({ ...searches, [key]: value ?? "" }));
    if (line.itemId) {
      this.changedSelections.add(key);
      this.priceVersions.set(key, (this.priceVersions.get(key) ?? 0) + 1);
      this.updateLine(key, old => ({ ...old, itemId: "", categoryId: "" }));
      this.priceState(key, "");
    }
  }

  changeItem(key: string) { this.searchItem(key, ""); }

  categoryHint(line: CaptureLineDraft) {
    const saved = this.savedLine(line.key);
    const item = this.items().find(row => row.id === line.itemId);
    return saved?.spendingItemId === line.itemId && line.categoryId === saved.expenseCategoryId && item && item.expenseCategoryId !== line.categoryId
      ? "The recorded category is kept for this saved line."
      : "Category comes from the selected item. Change the item to choose another.";
  }

  setLineKind(key: string, kind: CaptureLineDraft["kind"]) {
    if (this.locked()) return;
    const line = this.line(key);
    if (!line || line.kind === kind) return;
    if (
      (line.itemId || line.quantity || line.unitPrice || line.unitKey || this.itemSearches()[key]?.trim()) &&
      !window.confirm("Change line type? This clears the item/search and quantity/unit-price details, keeping the actual amount and receipt text.")
    )
      return;
    this.changedSelections.add(key);
    this.priceVersions.set(key, (this.priceVersions.get(key) ?? 0) + 1);
    this.itemSearches.update(searches => ({ ...searches, [key]: "" }));
    this.priceState(key, "");
    this.updateLine(key, old => ({ ...old, kind, itemId: "", quantity: "", unitPrice: "", unitKey: "", unitLabel: "", autoAmount: !old.amount }));
  }

  changeLine(
    key: string,
    field: "categoryId" | "quantity" | "unitPrice" | "amount" | "description" | "reference" | "promotion" | "receiptDescription" | "notes",
    value: string,
  ) {
    if (this.locked()) return;
    if (field === "categoryId" && this.line(key)?.kind === "item" && this.line(key)?.itemId) return;
    this.updateLine(key, line => {
      const updated = {
        ...line,
        [field]: value,
        autoAmount: field === "amount" ? false : line.autoAmount,
        priceTouched: field === "unitPrice" ? true : line.priceTouched,
      };
      return this.recalculate(updated);
    });
    this.error.set("");
  }

  createItem(key: string) {
    const home = this.home, generation = this.generation, line = this.line(key);
    if (!home || !line || line.kind !== "item" || !this.current(generation, home) || this.locked() || !this.categories().length) return;
    const editor = this.dialogs.open<SpendingItemCreate, SpendingItemCreateData, SpendingItem>(SpendingItemCreate, {
      data: { householdId: home, categories: this.categories(), expenseCategoryId: line.categoryId },
      width: "720px",
      maxWidth: "calc(100vw - 32px)",
      maxHeight: "calc(100dvh - 32px)",
      autoFocus: 'input[name="name"]',
      disableClose: true,
      closeOnNavigation: false,
    });
    this.itemEditor.set(editor);
    editor.afterClosed().subscribe(saved => {
      if (this.itemEditor() === editor) this.itemEditor.set(null);
      if (!this.current(generation, home)) return;
      if (saved && saved.householdId === home && this.line(key)) {
        this.itemCreated.emit(saved);
        this.applyItem(key, saved.id, saved);
      }
      const suggestions = [...this.deferredSuggestions.values()];
      this.deferredSuggestions.clear();
      for (const apply of suggestions) apply();
    });
  }

  selectItem(key: string, itemId: string) {
    if (this.locked()) return;
    this.applyItem(key, itemId);
  }

  private applyItem(key: string, itemId: string, createdItem?: SpendingItem) {
    const item = createdItem ?? this.items().find(row => row.id === itemId);
    if (!item || this.line(key)?.kind !== "item") return;
    this.changedSelections.add(key);
    this.itemSearches.update(searches => ({ ...searches, [key]: item.name }));
    this.priceVersions.set(key, (this.priceVersions.get(key) ?? 0) + 1);
    this.updateLine(key, line => ({
      ...line,
      itemId,
      categoryId: item.expenseCategoryId,
      quantity: "1",
      unitPrice: "",
      unitKey: "",
      unitLabel: "",
      priceTouched: false,
      amount: line.autoAmount ? "" : line.amount,
    }));
    void this.lookupPrice(key);
  }

  private recalculate(line: CaptureLineDraft) {
    const places = this.minorUnits();
    return line.itemId && line.autoAmount
      ? { ...line, amount: places === null ? "" : suggestedAmount(line.quantity, line.unitPrice, places) }
      : line;
  }

  suggestion(line: CaptureLineDraft) {
    const places = this.minorUnits();
    return places === null ? "" : suggestedAmount(line.quantity, line.unitPrice, places);
  }

  useSuggestion(key: string) {
    if (!this.locked()) this.updateLine(key, line => this.recalculate({ ...line, autoAmount: true }));
  }

  addLine(kind: CaptureLineDraft["kind"] = "item") {
    if (!this.locked()) this.draft.update(draft => ({ ...draft, lines: [...draft.lines, newCaptureLine(kind)] }));
  }

  purchaseLines() { return this.draft().lines.filter(line => line.kind !== "cost"); }
  costLines() { return this.draft().lines.filter(line => line.kind === "cost"); }

  addCost() {
    if (this.locked()) return;
    const categories = [...new Set(this.purchaseLines().map(line => line.categoryId).filter(Boolean))];
    this.draft.update(draft => ({
      ...draft,
      lines: [...draft.lines, { ...newCaptureLine("cost"), categoryId: categories.length === 1 ? categories[0] : "" }],
    }));
  }

  removeLine(key: string) {
    if (this.locked() || this.draft().lines.length === 1) return;
    this.draft.update(draft => ({ ...draft, lines: draft.lines.filter(line => line.key !== key) }));
    this.priceVersions.delete(key);
    this.changedSelections.delete(key);
    this.itemSearches.update(searches => { const next = { ...searches }; delete next[key]; return next; });
  }

  private priceState(key: string, text: string, hint = text) {
    this.priceStates.update(states => ({ ...states, [key]: text }));
    this.priceHints.update(hints => ({ ...hints, [key]: hint }));
  }

  private refreshPrices() {
    for (const line of this.draft().lines) {
      if (!line.itemId) continue;
      if (!line.priceTouched) this.updateLine(line.key, old => this.recalculate({ ...old, unitPrice: "" }));
      else this.updateLine(line.key, old => this.recalculate(old));
      void this.lookupPrice(line.key);
    }
  }

  private suggestPrice(key: string, amount: number, current: () => boolean) {
    const apply = () => {
      if (current() && !this.locked() && !this.line(key)?.priceTouched)
        this.updateLine(key, old => this.recalculate({ ...old, unitPrice: String(amount) }));
    };
    if (this.itemEditor()) this.deferredSuggestions.set(key, apply);
    else apply();
  }

  async lookupPrice(key: string) {
    const home = this.home, generation = this.generation, line = this.line(key), draft = this.draft();
    const version = (this.priceVersions.get(key) ?? 0) + 1;
    this.priceVersions.set(key, version);
    this.lastPrices.update(prices => ({ ...prices, [key]: null }));
    this.lastPriceStates.update(states => ({ ...states, [key]: "" }));
    if (!home || !line?.itemId || !draft.merchantId || !draft.currencyCode) {
      this.priceState(key, "Choose merchant and currency for a usual-price suggestion.");
      return;
    }
    const current = () =>
      this.current(generation, home) &&
      this.priceVersions.get(key) === version &&
      this.line(key)?.itemId === line.itemId &&
      this.draft().merchantId === draft.merchantId &&
      this.draft().currencyCode === draft.currencyCode &&
      this.draft().date === draft.date;
    this.priceState(key, "Loading price suggestion…");
    try {
      const query = new URLSearchParams({ merchantId: draft.merchantId, currencyCode: draft.currencyCode });
      const pendingUsual = firstValueFrom(this.spendingApi.lookupUsualPrice(home, line.itemId, query));
      const pendingLast = this.lookupLastPrice(key, home, line.itemId, draft, current);
      let usual: SpendingUsualPrice | null = null, usualUnavailable = false;
      try { usual = await pendingUsual; } catch { usualUnavailable = true; }
      if (!current()) return;
      if (usual) {
        this.priceState(key, `Usual price: ${usual.currencyCode} ${usual.usualUnitPrice} per ${usual.unitLabel}.`);
        this.suggestPrice(key, usual.usualUnitPrice, current);
        return;
      }
      const { price: last, unavailable: historyUnavailable } = await pendingLast;
      if (!current()) return;
      const merchantName = this.merchants().find(merchant => merchant.id === draft.merchantId)?.name ?? "the selected merchant";
      if (last) {
        this.priceState(
          key,
          `${usualUnavailable ? "Usual price unavailable." : "No saved usual price."} Last recorded price suggested below; check the actual price for this purchase.`,
          `Last recorded at ${merchantName}: ${last.currencyCode} ${last.unitPrice}. Check the price on this receipt.`,
        );
        this.suggestPrice(key, last.unitPrice, current);
      } else if (!validSpendingDate(draft.date)) {
        this.priceState(key, "Choose a valid purchase date to look up earlier prices.");
      } else if (historyUnavailable) {
        this.priceState(key, "Recorded price lookup unavailable. Enter the actual price or retry the lookup.");
      } else {
        this.priceState(
          key,
          usualUnavailable
            ? `Usual price unavailable; no earlier recorded price at ${merchantName} in ${draft.currencyCode}. Enter the actual price.`
            : `No usual price or earlier recorded price at ${merchantName} in ${draft.currencyCode}. Enter the actual unit price.`,
          `No earlier price found at ${merchantName}. Enter the actual price.`,
        );
      }
    } catch {
      if (current()) this.priceState(key, "Price suggestion unavailable. Enter an actual price or retry the lookup.");
    }
  }

  private async lookupLastPrice(
    key: string,
    home: string,
    itemId: string,
    draft: CaptureDraft,
    current: () => boolean,
  ): Promise<{ price: SpendingLastPrice | null; unavailable: boolean }> {
    if (!validSpendingDate(draft.date)) return { price: null, unavailable: false };
    this.lastPriceStates.update(states => ({ ...states, [key]: "Loading last recorded price…" }));
    try {
      const query = new URLSearchParams({ merchantId: draft.merchantId, currencyCode: draft.currencyCode, onOrBefore: draft.date });
      if (this.editing()) query.set("excludeRecordId", this.editing()!.id);
      const price = await firstValueFrom(this.spendingApi.lookupLastPaidPrice(home, itemId, query));
      if (!current()) return { price: null, unavailable: false };
      const valid = price && typeof price.unitPrice === "number" && typeof price.spendingDate === "string" && price.currencyCode === draft.currencyCode;
      this.lastPrices.update(prices => ({ ...prices, [key]: valid ? price : null }));
      this.lastPriceStates.update(states => ({ ...states, [key]: valid ? "" : "No earlier recorded price for this merchant and currency." }));
      return { price: valid ? price : null, unavailable: false };
    } catch {
      if (current()) this.lastPriceStates.update(states => ({ ...states, [key]: "Last recorded price unavailable; the usual-price lookup is separate." }));
      return { price: null, unavailable: true };
    }
  }

  useLastPrice(key: string) {
    const price = this.lastPrices()[key];
    if (price && !this.locked()) this.changeLine(key, "unitPrice", String(price.unitPrice));
  }

  addDiscount() {
    if (this.locked()) return;
    const categories = [...new Set(this.draft().lines.map(line => line.categoryId).filter(Boolean))];
    this.draft.update(draft => ({
      ...draft,
      discounts: [...draft.discounts, { key: crypto.randomUUID(), categoryId: categories.length === 1 ? categories[0] : "", amount: "", description: "" }],
    }));
  }

  changeDiscount(key: string, field: "categoryId" | "amount" | "description", value: string) {
    if (!this.locked()) {
      this.draft.update(draft => ({
        ...draft,
        discounts: draft.discounts.map(discount => discount.key === key ? { ...discount, [field]: value } : discount),
      }));
      this.error.set("");
    }
  }

  removeDiscount(key: string) {
    if (!this.locked()) this.draft.update(draft => ({ ...draft, discounts: draft.discounts.filter(discount => discount.key !== key) }));
  }

  purchaseTotal() { return computeLineTotal(this.purchaseLines(), this.minorUnits()); }
  costTotal() { return computeLineTotal(this.costLines(), this.minorUnits()); }
  gross() { return computeLineTotal(this.draft().lines, this.minorUnits()); }
  discountTotal() { return computeDiscountTotal(this.draft().discounts, this.minorUnits()); }
  total() { return computeNetTotal(this.draft().lines, this.draft().discounts, this.minorUnits()); }
  discountsValid() { return areDiscountsValid(this.draft().lines, this.draft().discounts, this.minorUnits()); }
  discountError() {
    return this.draft().discounts.length &&
      this.draft().discounts.every(discount => discount.categoryId && discount.amount) &&
      !this.discountsValid()
      ? "Use positive discounts in the receipt currency. Discounts cannot exceed the entered lines in their assigned category."
      : "";
  }
  difference() { return computeReceiptDifference(this.draft(), this.minorUnits()); }
  hasDifference() { const value = this.difference(); return value !== null && Number(value) !== 0; }

  valid() {
    return !!this.home && this.w.current()?.id === this.home &&
      isCaptureDraftValid(this.draft(), this.minorUnits(), line => this.historicalAmountOnly(line));
  }

  historicalAmountOnly(line: CaptureLineDraft) {
    const saved = this.savedLine(line.key);
    return !this.changedSelections.has(line.key) && !!saved && saved.spendingItemId === line.itemId &&
      saved.quantity === null && saved.unitPrice === null && !line.quantity && !line.unitPrice;
  }

  private request(): SpendingCaptureRequest {
    this.id ??= crypto.randomUUID();
    return buildCaptureRequest(this.draft(), this.id, this.minorUnits()!, !!this.editing());
  }

  editOperation() {
    return detectCaptureEditOperation(this.originalDraft, this.draft());
  }

  private requireRecord(record: SpendingRecord, home: string, id: string) {
    if (record?.householdId !== home || record?.id !== id)
      throw new Error("The returned purchase does not match the requested household and record. Your draft is retained.");
  }

  async saveEdit() {
    const record = this.editing(), home = this.home, generation = this.generation;
    if (!record || !home || !this.current(generation, home) || this.locked() || !this.valid() || !this.hasUnsavedChanges()) return;
    const request = this.request();
    const { suffix, body } = buildCaptureEditPayload(
      this.editOperation(),
      record,
      request,
      this.originalDraft!,
      this.draft(),
      this.minorUnits()!,
    );
    this.saving.set(true);
    this.error.set("");
    try {
      const saved = await firstValueFrom(this.spendingApi.updateRecord(home, record.id, suffix, body));
      if (this.current(generation, home)) {
        this.requireRecord(saved, home, record.id);
        this.reset();
        this.saved.emit(saved);
      }
    } catch (error) {
      if (this.current(generation, home)) {
        const rejected = error instanceof HttpErrorResponse && error.status === 400;
        this.editNeedsReload.set(!rejected);
        if (!rejected) this.mutationUncertain.emit();
        this.error.set(message(error) + (rejected ? "" : " The record may have changed or the save may have succeeded. Your draft is retained. Reload the saved version before another save."));
      }
    } finally {
      if (this.current(generation, home)) this.saving.set(false);
    }
  }

  async reloadEdit() {
    const record = this.editing(), home = this.home, generation = this.generation;
    if (!record || !home || !this.current(generation, home) || this.busy()) return;
    if (this.hasUnsavedChanges() && !window.confirm("Reload the saved version and discard these local edits? The previous save may have succeeded.")) return;
    this.checking.set(true);
    this.error.set("");
    try {
      const latest = await firstValueFrom(this.spendingApi.getRecord(home, record.id));
      if (!this.current(generation, home)) return;
      this.requireRecord(latest, home, record.id);
      this.reloaded.emit(latest);
      if (latest.isVoided) {
        this.editNeedsReload.set(true);
        this.error.set("This record has been voided. Cancel editing to return to history.");
      } else this.reset(latest);
    } catch (error) {
      if (this.current(generation, home)) this.error.set(message(error));
    } finally {
      if (this.current(generation, home)) this.checking.set(false);
    }
  }

  cancelEdit() { if (this.canLeave()) this.cancelled.emit(); }

  async save() {
    if (this.editing()) { await this.saveEdit(); return; }
    if (this.busy() || this.itemEditor() || this.disabled() || (!this.frozen() && !this.valid())) return;
    const home = this.home!, generation = this.generation, request = this.frozen() ?? this.request();
    if (!home || !this.current(generation, home)) return;
    this.frozen.set(request);
    this.saving.set(true);
    this.error.set("");
    try {
      const saved = await firstValueFrom(this.spendingApi.createRecord(home, request));
      if (!this.current(generation, home)) return;
      this.requireRecord(saved, home, request.id);
      this.reset();
      this.saved.emit(saved);
    } catch (error) {
      if (!this.current(generation, home)) return;
      if (error instanceof HttpErrorResponse && (error.status === 400 || error.status === 404)) this.frozen.set(null);
      else this.mutationUncertain.emit();
      this.error.set(message(error));
    } finally {
      if (this.current(generation, home)) this.saving.set(false);
    }
  }

  async checkSaved() {
    const request = this.frozen(), home = this.home, generation = this.generation;
    if (!request || !home || !this.current(generation, home) || this.busy()) return;
    this.checking.set(true);
    try {
      const saved = await firstValueFrom(this.spendingApi.getRecord(home, request.id));
      if (this.current(generation, home)) {
        this.requireRecord(saved, home, request.id);
        this.reset();
        this.saved.emit(saved);
      }
    } catch (error) {
      if (this.current(generation, home)) {
        this.error.set(error instanceof HttpErrorResponse && error.status === 404
          ? "No saved record found yet. Retry the same save to avoid creating a duplicate."
          : message(error));
      }
    } finally {
      if (this.current(generation, home)) this.checking.set(false);
    }
  }

  clear() {
    if (this.busy()) return;
    if (
      (this.frozen() || this.hasUnsavedChanges()) &&
      !window.confirm(this.frozen()
        ? "The previous save may have succeeded. Check the saved record first. Clear this local draft anyway?"
        : "Clear this purchase draft?")
    )
      return;
    this.reset();
  }

  private reset(record: SpendingRecord | null = null) {
    this.generation++;
    this.id = null;
    this.priceVersions.clear();
    this.deferredSuggestions.clear();
    this.changedSelections.clear();
    this.itemEditor()?.close();
    this.itemEditor.set(null);
    const draft = record ? draftFromSpendingRecord(record) : blankCaptureDraft();
    this.editing.set(record);
    this.editNeedsReload.set(false);
    this.originalDraft = record ? structuredClone(draft) : null;
    this.draft.set(draft);
    this.baseline = persistedCaptureFingerprint(draft);
    this.frozen.set(null);
    this.error.set("");
    this.saving.set(false);
    this.checking.set(false);
    this.priceStates.set({});
    this.priceHints.set({});
    this.lastPrices.set({});
    this.lastPriceStates.set({});
    this.itemSearches.set({});
    this.formVersion.update(version => version + 1);
    if (record) for (const line of draft.lines) if (line.itemId) void this.lookupPrice(line.key);
  }

  hasUnsavedChanges() {
    return !!this.frozen() || this.editNeedsReload() || (this.itemEditor()?.componentInstance?.dirty() ?? false) ||
      this.draft().lines.some(line => !line.itemId && !!this.itemSearches()[line.key]?.trim()) ||
      persistedCaptureFingerprint(this.draft()) !== this.baseline;
  }

  canLeave() {
    return !this.busy() && (!this.hasUnsavedChanges() || window.confirm(
      this.frozen()
        ? "A save may have succeeded. Leave this draft and check history before entering the purchase again?"
        : "Discard this unsaved purchase draft?",
    ));
  }
}
