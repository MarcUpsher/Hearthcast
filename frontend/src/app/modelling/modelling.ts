import { Inventory, Snapshot } from "../snapshots/models";
import {
  Component,
  DestroyRef,
  HostListener,
  computed,
  effect,
  inject,
  signal,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { MatButtonModule } from "@angular/material/button";
import { MatFormFieldModule } from "@angular/material/form-field";
import { MatInputModule } from "@angular/material/input";
import { MatSelectModule } from "@angular/material/select";
import { MatSlideToggleModule } from "@angular/material/slide-toggle";
import { MatCheckboxModule } from "@angular/material/checkbox";
import { Subscription, firstValueFrom, switchMap, timer } from "rxjs";
import { SnapshotsApi } from "../snapshots/snapshots-api";
import { ModellingApi } from "./modelling-api";
import { Workspace } from "../core/workspace";
import { message } from "../core/api-errors";
import { money, currencySymbol, MoneyInput } from "../core/money";
import { currencyOptions } from "../core/location-options";
import {
  LoanSettings,
  ProjectionRun,
  ProjectionInputs,
  ProjectionPreset,
} from "./models";
import {
  AssetOption,
  GroupOption,
  buildAssetOptions,
  buildGroupOptions,
  buildPresetDraftKey,
  buildProjectionInputs,
  collectSnapshotCurrencies,
  defaultAssumptions as defaults,
  newCurrencyPot as newPot,
  newLoanSettings as newLoan,
  reconcileGroupCurrencyPots,
  validateProjectionScenario,
} from "./modelling-model";
import { ProjectionChart } from "./chart/projection-chart";
import { GrowthBreakdown } from "./results/growth-breakdown";
import { ExpenseTarget } from "./results/expense-target";

@Component({
  imports: [
    ProjectionChart,
    GrowthBreakdown,
    ExpenseTarget,
    FormsModule,
    MoneyInput,
    RouterLink,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatCheckboxModule,
  ],
  templateUrl: "modelling.html",
  styleUrl: "modelling.scss",
})
export class Modelling {
  private readonly snapshotsApi = inject(SnapshotsApi);
  private readonly modellingApi = inject(ModellingApi);
  w = inject(Workspace);
  inventory = signal<Inventory[]>([]);
  snapshot = signal<Snapshot | null>(null);
  result = signal<ProjectionRun | null>(null);
  loading = signal(false);
  pending = signal(false);
  error = signal("");
  validation = signal("");
  adjusted = signal(false);
  investmentGroups = signal<string[]>([]);
  savingsGroups = signal<string[]>([]);
  selectedAssets = signal<string[]>([]);
  presets = signal<ProjectionPreset[]>([]);
  savingPreset = signal(false);
  presetError = signal("");
  presetStatus = signal("");
  presetsLoaded = signal(false);
  presetId = "";
  presetName = "";
  presetDefault = false;
  private savedDraft = "";
  private retainedUnsavedDraft = false;
  private householdVersion = 0;
  private presetListVersion = 0;
  assumptions = defaults();
  snapshotId = "";
  loans: Record<string, LoanSettings> = {};
  private groupNames = new Map<string, GroupOption>();
  private assetNames = new Map<string, AssetOption>();
  private projectionSub?: Subscription;
  private loadSub?: Subscription;
  private snapshotSub?: Subscription;
  private presetReloadSub?: Subscription;
  private cancelLoadPending?: () => void;
  private cancelSnapshotPending?: () => void;
  private cancelPresetReloadPending?: () => void;
  private destroyed = false;
  money = money;
  symbol = currencySymbol;
  currencyChoices = currencyOptions;

  currencies = computed(() =>
    collectSnapshotCurrencies(this.snapshot(), this.assumptions.currencyCode),
  );
  otherCurrencies = computed(() =>
    currencyOptions.filter((c) => !this.currencies().includes(c.id)),
  );
  groups = computed(() =>
    buildGroupOptions(
      this.snapshot(),
      [...this.investmentGroups(), ...this.savingsGroups()],
      this.groupNames,
    ),
  );
  assets = computed(() =>
    buildAssetOptions(this.snapshot(), this.selectedAssets(), this.assetNames),
  );
  chosenAssets = computed(() =>
    this.assets().filter((a) => this.selectedAssets().includes(a.id)),
  );
  balances = computed(() => {
    const rows = this.result()?.months;
    const key = this.adjusted() ? "inflationAdjusted" : "nominal";
    return rows?.length
      ? { starting: rows[0][key], final: rows.at(-1)![key] }
      : null;
  });
  omitted = computed(
    () =>
      this.result()?.coverage.filter((c) =>
        ["NotSelected", "ExcludedFromHousehold"].includes(c.disposition),
      ) ?? [],
  );
  assetLabels = computed(() => {
    this.snapshot();
    return new Map([...this.assetNames].map(([id, asset]) => [id, asset.name]));
  });
  payoffs = computed(() => this.result()?.months?.at(-1)?.financedAssets ?? []);

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.householdVersion++;
      this.cancelLoads();
      this.invalidate();
    });
    effect(() => {
      const home = this.w.current()?.id;
      this.householdVersion++;
      this.presets.set([]);
      this.presetsLoaded.set(false);
      this.savingPreset.set(false);
      this.presetError.set("");
      this.presetStatus.set("");
      this.presetId = "";
      this.presetName = "";
      this.presetDefault = false;
      this.savedDraft = "";
      this.retainedUnsavedDraft = false;
      this.cancelLoads();
      this.invalidate();
      this.snapshot.set(null);
      this.result.set(null);
      this.inventory.set([]);
      this.investmentGroups.set([]);
      this.savingsGroups.set([]);
      this.selectedAssets.set([]);
      this.groupNames.clear();
      this.assetNames.clear();
      this.loans = {};
      this.assumptions = defaults();
      this.adjusted.set(false);
      this.snapshotId = "";
      this.error.set("");
      this.validation.set("");
      this.loading.set(false);
      if (home) void this.initialize(home);
    });
  }
  private cancelLoads() {
    this.loadSub?.unsubscribe();
    this.loadSub = undefined;
    this.snapshotSub?.unsubscribe();
    this.snapshotSub = undefined;
    this.presetReloadSub?.unsubscribe();
    this.presetReloadSub = undefined;
    const settleLoad = this.cancelLoadPending;
    this.cancelLoadPending = undefined;
    settleLoad?.();
    const settleSnap = this.cancelSnapshotPending;
    this.cancelSnapshotPending = undefined;
    settleSnap?.();
    const settlePreset = this.cancelPresetReloadPending;
    this.cancelPresetReloadPending = undefined;
    settlePreset?.();
  }
  private invalidate() {
    this.projectionSub?.unsubscribe();
    this.projectionSub = undefined;
    this.pending.set(false);
  }
  initialize(home: string): Promise<void> {
    this.cancelLoads();
    const householdVersion = this.householdVersion;
    this.loading.set(true);
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (this.cancelLoadPending === done) this.cancelLoadPending = undefined;
        resolve();
      };
      this.cancelLoadPending = done;

      let snapshotsResult:
        | { status: "fulfilled"; value: Inventory[] }
        | { status: "rejected"; reason: unknown }
        | undefined;
      let presetsResult:
        | { status: "fulfilled"; value: ProjectionPreset[] }
        | { status: "rejected"; reason: unknown }
        | undefined;

      const sub = new Subscription();
      this.loadSub = sub;
      const finish = async () => {
        if (!snapshotsResult || !presetsResult) return;
        if (this.destroyed || this.loadSub !== sub) {
          done();
          return;
        }
        this.loadSub = undefined;
        try {
          if (presetsResult.status === "fulfilled") {
            this.presets.set(presetsResult.value);
            this.presetsLoaded.set(true);
            const preferred = presetsResult.value.find((p) => p.isDefault);
            if (preferred) this.applyPreset(preferred);
          } else this.presetError.set(message(presetsResult.reason));
          if (snapshotsResult.status === "rejected")
            throw snapshotsResult.reason;
          const rows = snapshotsResult.value;
          this.inventory.set(rows);
          if (rows.length) await this.selectSnapshot(rows[0].id);
          if (
            householdVersion === this.householdVersion &&
            !this.destroyed &&
            !this.presetId
          )
            this.savedDraft = this.draftKey();
        } catch (e) {
          if (householdVersion === this.householdVersion && !this.destroyed)
            this.error.set(message(e));
        } finally {
          if (householdVersion === this.householdVersion && !this.destroyed)
            this.loading.set(false);
          done();
        }
      };

      sub.add(
        this.snapshotsApi.list(home).subscribe({
          next: (value) => {
            snapshotsResult = { status: "fulfilled", value };
            void finish();
          },
          error: (reason) => {
            snapshotsResult = { status: "rejected", reason };
            void finish();
          },
        }),
      );
      sub.add(
        this.modellingApi.listPresets(home).subscribe({
          next: (value) => {
            presetsResult = { status: "fulfilled", value };
            void finish();
          },
          error: (reason) => {
            presetsResult = { status: "rejected", reason };
            void finish();
          },
        }),
      );
    });
  }
  private inputs(): ProjectionInputs {
    return buildProjectionInputs(
      this.assumptions,
      this.adjusted(),
      this.investmentGroups(),
      this.savingsGroups(),
      this.selectedAssets(),
      this.loans,
    );
  }
  private draftKey() {
    return buildPresetDraftKey(this.presetName, this.presetDefault, this.inputs());
  }
  presetDirty() {
    return (
      this.retainedUnsavedDraft ||
      (!!this.savedDraft && this.draftKey() !== this.savedDraft)
    );
  }
  canLeave() {
    return (
      !this.savingPreset() &&
      (!this.presetDirty() || window.confirm("Discard unsaved preset changes?"))
    );
  }
  @HostListener("window:beforeunload", ["$event"])
  beforeUnload(event: BeforeUnloadEvent) {
    if (this.presetDirty() || this.savingPreset()) {
      event.preventDefault();
      event.returnValue = "";
    }
  }
  private applyPreset(preset: ProjectionPreset) {
    this.invalidate();
    this.presetId = preset.id;
    this.presetName = preset.name;
    this.presetDefault = preset.isDefault;
    const inputs = structuredClone(preset.inputs);
    this.assumptions = inputs.assumptions;
    this.adjusted.set(inputs.assumptions.showInflationAdjustedValues);
    this.investmentGroups.set(
      inputs.groups
        .filter((g) => g.bucket === "Investment")
        .map((g) => g.groupId),
    );
    this.savingsGroups.set(
      inputs.groups.filter((g) => g.bucket === "Savings").map((g) => g.groupId),
    );
    this.selectedAssets.set(
      inputs.financedAssets.map((a) => a.financedAssetId),
    );
    this.resetLoans();
    for (const loan of inputs.financedAssets)
      this.loans[loan.financedAssetId] = loan;
    this.savedDraft = this.draftKey();
    this.retainedUnsavedDraft = false;
  }
  loadPreset(id: string) {
    if (!this.canLeave()) return;
    this.presetError.set("");
    this.presetStatus.set("");
    const preset = this.presets().find((p) => p.id === id);
    if (id && !preset) return;
    if (preset) this.applyPreset(preset);
    else {
      this.presetId = "";
      this.presetName = "";
      this.presetDefault = false;
      const currencyCode = this.currencies()[0] ?? "";
      this.assumptions = {
        ...defaults(),
        currencyCode,
        currencies: currencyCode ? [newPot(currencyCode)] : [],
      };
      this.adjusted.set(false);
      this.investmentGroups.set([]);
      this.savingsGroups.set([]);
      this.selectedAssets.set([]);
      this.resetLoans();
      this.savedDraft = this.draftKey();
      this.retainedUnsavedDraft = false;
    }
    this.reconcileSelectedGroupCurrencies();
    this.changed();
  }
  private resetLoans() {
    this.loans = Object.fromEntries(
      (this.snapshot()?.financedAssetSnapshots ?? []).map((a) => [
        a.financedAssetId,
        newLoan(a.financedAssetId),
      ]),
    );
  }
  canSavePreset() {
    return (
      !!this.presetName.trim() &&
      !this.numericError() &&
      !this.savingPreset() &&
      !this.loading() &&
      !!this.snapshot()
    );
  }
  async savePreset(asNew = false) {
    if (!this.canSavePreset()) return;
    const home = this.w.current()?.id;
    if (!home) return;
    const version = this.householdVersion;
    const id = asNew ? "" : this.presetId;
    const body = {
      name: this.presetName.trim(),
      isDefault: this.presetDefault,
      inputs: this.inputs(),
    };
    this.presetListVersion++;
    this.savingPreset.set(true);
    this.presetError.set("");
    this.presetStatus.set("");
    try {
      const saved = await firstValueFrom(
        this.modellingApi.savePreset(home, id || null, body),
      );
      if (version !== this.householdVersion || this.destroyed) return;
      this.presets.update((rows) =>
        [
          ...rows
            .filter((p) => p.id !== saved.id)
            .map((p) => (saved.isDefault ? { ...p, isDefault: false } : p)),
          saved,
        ].sort((a, b) => a.name.localeCompare(b.name)),
      );
      this.presetId = saved.id;
      this.presetName = saved.name;
      this.savedDraft = this.draftKey();
      this.retainedUnsavedDraft = false;
      this.presetStatus.set("Preset saved.");
    } catch (e) {
      if (version === this.householdVersion && !this.destroyed)
        this.presetError.set(message(e));
    } finally {
      if (version === this.householdVersion && !this.destroyed)
        this.savingPreset.set(false);
    }
  }
  async deletePreset() {
    const id = this.presetId;
    const home = this.w.current()?.id;
    if (
      !id ||
      !home ||
      this.savingPreset() ||
      !window.confirm(
        "Delete this saved preset? Your current assumptions will remain on screen.",
      )
    )
      return;
    const version = this.householdVersion;
    this.presetListVersion++;
    this.savingPreset.set(true);
    this.presetError.set("");
    this.presetStatus.set("");
    try {
      await firstValueFrom(this.modellingApi.deletePreset(home, id));
      if (version !== this.householdVersion || this.destroyed) return;
      this.presets.update((rows) => rows.filter((p) => p.id !== id));
      this.presetId = "";
      this.presetDefault = false;
      this.savedDraft = "";
      this.retainedUnsavedDraft = true;
      this.presetStatus.set(
        "Preset deleted. Current assumptions have been kept.",
      );
    } catch (e) {
      if (version === this.householdVersion && !this.destroyed)
        this.presetError.set(message(e));
    } finally {
      if (version === this.householdVersion && !this.destroyed)
        this.savingPreset.set(false);
    }
  }
  reloadPresets(): Promise<void> {
    const home = this.w.current()?.id;
    if (!home || this.savingPreset()) return Promise.resolve();
    this.presetReloadSub?.unsubscribe();
    this.presetReloadSub = undefined;
    const settlePrev = this.cancelPresetReloadPending;
    this.cancelPresetReloadPending = undefined;
    settlePrev?.();
    const version = this.householdVersion;
    const listVersion = ++this.presetListVersion;
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (this.cancelPresetReloadPending === done)
          this.cancelPresetReloadPending = undefined;
        resolve();
      };
      this.cancelPresetReloadPending = done;
      const sub = new Subscription();
      this.presetReloadSub = sub;
      sub.add(
        this.modellingApi.listPresets(home).subscribe({
          next: (presets) => {
            if (this.presetReloadSub === sub) this.presetReloadSub = undefined;
            if (
              version === this.householdVersion &&
              listVersion === this.presetListVersion &&
              !this.destroyed
            ) {
              this.presets.set(presets);
              this.presetsLoaded.set(true);
              this.presetError.set("");
            }
            done();
          },
          error: (e) => {
            if (this.presetReloadSub === sub) this.presetReloadSub = undefined;
            if (
              version === this.householdVersion &&
              listVersion === this.presetListVersion &&
              !this.destroyed
            )
              this.presetError.set(message(e));
            done();
          },
        }),
      );
    });
  }
  selectSnapshot(id: string): Promise<void> {
    const home = this.w.current()?.id;
    if (!home) return Promise.resolve();
    this.snapshotSub?.unsubscribe();
    this.snapshotSub = undefined;
    const settlePrev = this.cancelSnapshotPending;
    this.cancelSnapshotPending = undefined;
    settlePrev?.();
    const householdVersion = this.householdVersion;
    this.invalidate();
    this.snapshotId = id;
    this.snapshot.set(null);
    this.result.set(null);
    this.loading.set(true);
    this.error.set("");
    this.validation.set("");
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (this.cancelSnapshotPending === done)
          this.cancelSnapshotPending = undefined;
        resolve();
      };
      this.cancelSnapshotPending = done;
      const sub = new Subscription();
      this.snapshotSub = sub;
      sub.add(
        this.snapshotsApi.get(home, id).subscribe({
          next: (snapshot) => {
            if (
              this.destroyed ||
              householdVersion !== this.householdVersion ||
              this.snapshotSub !== sub
            ) {
              done();
              return;
            }
            this.snapshotSub = undefined;
            for (const item of snapshot.itemSnapshots)
              this.groupNames.set(item.groupId, {
                id: item.groupId,
                name: item.groupName,
                category: item.categoryName,
              });
            for (const a of snapshot.financedAssetSnapshots) {
              this.assetNames.set(a.financedAssetId, {
                id: a.financedAssetId,
                name: a.assetName,
                currency: a.currencyCode,
                value: a.currentValuation,
                debt: a.outstandingLoanBalance,
              });
              this.loans[a.financedAssetId] ??= newLoan(a.financedAssetId);
            }
            this.snapshot.set(snapshot);
            if (
              !this.assumptions.currencyCode &&
              !this.hasContributions() &&
              !this.selectedAssets().length
            )
              this.assumptions.currencyCode = this.currencies()[0] ?? "";
            if (
              !this.assumptions.currencies.length &&
              this.assumptions.currencyCode
            )
              this.assumptions.currencies.push(
                newPot(this.assumptions.currencyCode),
              );
            this.reconcileSelectedGroupCurrencies();
            this.loading.set(false);
            this.changed();
            done();
          },
          error: (e) => {
            if (this.snapshotSub === sub) {
              this.snapshotSub = undefined;
              if (householdVersion === this.householdVersion && !this.destroyed) {
                this.error.set(message(e));
                this.loading.set(false);
              }
            }
            done();
          },
        }),
      );
    });
  }
  hasContributions() {
    return this.assumptions.currencies.some(
      (c) => c.monthlyInvestmentContribution || c.monthlySavingsContribution,
    );
  }
  potCodes() {
    return this.assumptions.currencies.map((c) => c.currencyCode);
  }
  viewCurrencyChanged() {
    if (!this.assumptions.currencies.length && this.assumptions.currencyCode)
      this.assumptions.currencies.push(newPot(this.assumptions.currencyCode));
    this.changed();
  }
  setExpenseTarget(enabled: boolean) {
    this.assumptions.expenseTarget = enabled
      ? {
          annualExpenses: null,
          currencyCode: this.assumptions.currencyCode,
          annualWithdrawalRatePercent: 4,
          includeSavings: false,
        }
      : null;
    this.changed();
  }
  addCurrency(code: string) {
    if (!this.potCodes().includes(code))
      this.assumptions.currencies.push(newPot(code));
    this.changed();
  }
  isDestination(code: string) {
    return this.selectedAssets().some(
      (id) => this.loans[id]?.investmentCurrencyAfterPayoff === code,
    );
  }
  removeCurrency(code: string) {
    if (!this.isDestination(code))
      this.assumptions.currencies = this.assumptions.currencies.filter(
        (c) => c.currencyCode !== code,
      );
    this.changed();
  }

  retry() {
    if (this.snapshot()) this.changed();
    else if (this.snapshotId) void this.selectSnapshot(this.snapshotId);
    else if (this.w.current()) void this.initialize(this.w.current()!.id);
  }

  setGroups(bucket: "Investment" | "Savings", ids: string[]) {
    (bucket === "Investment" ? this.investmentGroups : this.savingsGroups).set(
      ids,
    );
    this.reconcileSelectedGroupCurrencies();
    this.changed();
  }
  private reconcileSelectedGroupCurrencies() {
    reconcileGroupCurrencyPots(
      this.snapshot(),
      [...this.investmentGroups(), ...this.savingsGroups()],
      this.assumptions.currencies,
    );
  }
  setAssets(ids: string[]) {
    this.selectedAssets.set(ids);
    for (const id of ids)
      if (this.loans[id] && !this.loans[id].investmentCurrencyAfterPayoff)
        this.loans[id].investmentCurrencyAfterPayoff = this.potCodes()[0] ?? "";
    this.changed();
  }
  private numericError() {
    return validateProjectionScenario(
      this.assumptions,
      this.investmentGroups(),
      this.savingsGroups(),
      this.selectedAssets(),
      this.loans,
      this.potCodes(),
    );
  }
  changed() {
    this.invalidate();
    this.error.set("");
    const error = this.numericError();
    this.validation.set(error);
    if (error || !this.snapshot() || this.loading()) {
      this.result.set(null);
      return;
    }
    if (
      !this.investmentGroups().length &&
      !this.savingsGroups().length &&
      !this.selectedAssets().length &&
      !this.hasContributions() &&
      !this.assumptions.expenseTarget
    ) {
      this.result.set(null);
      return;
    }
    const home = this.w.current()!.id,
      snapshot = this.snapshotId;
    const inputs = this.inputs();
    this.pending.set(true);
    const sub = new Subscription();
    this.projectionSub = sub;
    sub.add(
      timer(300)
        .pipe(
          switchMap(() =>
            this.modellingApi.runProjection(home, snapshot, inputs),
          ),
        )
        .subscribe({
          next: (result) => {
            if (this.projectionSub !== sub || this.destroyed) return;
            this.projectionSub = undefined;
            this.result.set(result);
            this.pending.set(false);
          },
          error: (e) => {
            if (this.projectionSub !== sub || this.destroyed) return;
            this.projectionSub = undefined;
            this.result.set(null);
            this.error.set(message(e));
            this.pending.set(false);
          },
        }),
    );
  }
  assetName(id: string) {
    return this.assetNames.get(id)?.name ?? id;
  }
}
