import { money, currencySymbol, MoneyInput } from "../core/money";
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
import { Router, RouterLink, ActivatedRoute } from "@angular/router";
import { MatButtonModule } from "@angular/material/button";
import { MatFormFieldModule } from "@angular/material/form-field";
import { MatSelectModule } from "@angular/material/select";
import { MatInputModule } from "@angular/material/input";
import {
  Subscription,
  firstValueFrom,
  forkJoin,
  map,
  of,
  switchMap,
} from "rxjs";
import { SnapshotsApi } from "./snapshots-api";
import { SetupApi } from "../setup/setup-api";
import { Workspace } from "../core/workspace";
import { Inventory, Snapshot } from "./models";
import { Item, Asset, Category, Group } from "../setup/models";
import { message } from "../core/api-errors";
import {
  CaptureMode,
  Entry,
  buildAddedItemRow,
  buildEditorRows,
  buildSnapshotSaveRequest,
  groupEditorRows,
} from "./editor-model";

export type { CaptureMode, Entry } from "./editor-model";

@Component({
  imports: [
    FormsModule,
    MoneyInput,
    RouterLink,
    MatButtonModule,
    MatFormFieldModule,
    MatSelectModule,
    MatInputModule,
  ],
  templateUrl: "editor.html",
  styleUrl: "editor.scss",
})
export class SnapshotEditor {
  readonly money = money;
  readonly currencySymbol = currencySymbol;
  readonly w = inject(Workspace);
  private readonly snapshotsApi = inject(SnapshotsApi);
  private readonly setupApi = inject(SetupApi);
  readonly router = inject(Router);
  readonly route = inject(ActivatedRoute);
  readonly rows = signal<Entry[]>([]);
  private readonly collator = new Intl.Collator("en", {
    numeric: true,
    sensitivity: "base",
  });
  readonly groupedRows = computed(() =>
    groupEditorRows(this.rows(), this.collator),
  );
  readonly inventory = signal<Inventory[]>([]);
  readonly source = signal<Snapshot | null>(null);
  readonly busy = signal(false);
  readonly error = signal("");
  readonly saving = signal(false);
  readonly ready = signal(false);
  private baseline: string | null = null;
  private previousMode: CaptureMode = this.route.snapshot.queryParamMap.get(
    "correct",
  )
    ? "correct"
    : "next";
  private captureDate = new Date().toLocaleDateString("en-CA");
  private capturePrecision = 2;
  mode: CaptureMode = this.route.snapshot.queryParamMap.get("correct")
    ? "correct"
    : "next";
  sourceId = this.route.snapshot.queryParamMap.get("correct") ?? "";
  precision = 2;
  date = new Date().toLocaleDateString("en-CA");
  private loadSub?: Subscription;
  private cancelPending?: () => void;
  private destroyed = false;
  items: Item[] = [];
  assets: Asset[] = [];
  categories: Category[] = [];
  groups: Group[] = [];
  itemToAdd = "";

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.cancelLoad();
    });
    effect(() => {
      if (this.w.current()) void this.load();
      else {
        this.cancelLoad();
        this.ready.set(false);
        this.rows.set([]);
        this.source.set(null);
      }
    });
  }

  private cancelLoad() {
    this.loadSub?.unsubscribe();
    this.loadSub = undefined;
    const settle = this.cancelPending;
    this.cancelPending = undefined;
    settle?.();
  }

  private fingerprint() {
    return JSON.stringify([
      this.date,
      this.precision,
      this.rows().map((r) => [r.id, r.kind, r.mode, r.amount]),
    ]);
  }

  hasUnsavedChanges() {
    return (
      this.ready() &&
      this.baseline !== null &&
      this.baseline !== this.fingerprint()
    );
  }

  canLeave() {
    return (
      !this.saving() &&
      (!this.hasUnsavedChanges() || confirm("Discard unsaved snapshot edits?"))
    );
  }

  changeMode(mode: CaptureMode, select?: { value: string }) {
    if (this.busy() || !this.canLeave()) {
      if (select) select.value = this.mode;
      return;
    }
    this.mode = mode;
    void this.load();
  }

  changeSource(id: string, select?: { value: string }) {
    if (this.busy() || !this.canLeave()) {
      if (select) select.value = this.sourceId;
      return;
    }
    this.sourceId = id;
    void this.load();
  }

  @HostListener("window:beforeunload", ["$event"])
  beforeUnload(event: BeforeUnloadEvent) {
    if (this.saving() || this.hasUnsavedChanges()) {
      event.preventDefault();
      event.returnValue = "";
    }
  }

  async load() {
    if (!this.w.current()) return;
    if (this.mode === "correct" && this.previousMode !== "correct") {
      this.captureDate = this.date;
      this.capturePrecision = this.precision;
    } else if (this.mode !== "correct" && this.previousMode === "correct") {
      this.date = this.captureDate || new Date().toLocaleDateString("en-CA");
      this.precision = this.capturePrecision;
    }
    this.previousMode = this.mode;
    this.ready.set(false);
    this.baseline = null;
    this.rows.set([]);
    this.source.set(null);
    this.cancelLoad();
    const householdId = this.w.current()?.id;
    if (!householdId) return;
    this.busy.set(true);
    this.error.set("");
    try {
      const data = await new Promise<{
        inventory: Inventory[];
        items: Item[];
        assets: Asset[];
        categories: Category[];
        groups: Group[];
        source: Snapshot | null;
      } | null>((resolve, reject) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          if (this.cancelPending === done) this.cancelPending = undefined;
          resolve(null);
        };
        this.cancelPending = done;
        const sub = new Subscription();
        this.loadSub = sub;
        sub.add(
          forkJoin([
            this.snapshotsApi.list(householdId),
            this.setupApi.getTrackedItems(householdId),
            this.setupApi.getFinancedAssets(householdId),
            this.setupApi.getCategories(householdId),
          ])
            .pipe(
              switchMap(([inventory, items, assets, categories]) =>
                (categories.length
                  ? forkJoin(
                      categories.map((c) =>
                        this.setupApi.getGroups(householdId, c.id),
                      ),
                    ).pipe(map((lists) => lists.flat()))
                  : of([] as Group[])
                ).pipe(
                  switchMap((groups) => {
                    const chosenSourceId = inventory.some(
                      (i) => i.id === this.sourceId,
                    )
                      ? this.sourceId
                      : (inventory[0]?.id ?? "");
                    const source$ = chosenSourceId
                      ? this.snapshotsApi.get(householdId, chosenSourceId)
                      : of<Snapshot | null>(null);
                    return source$.pipe(
                      map((source) => ({
                        inventory,
                        items,
                        assets,
                        categories,
                        groups,
                        source,
                        chosenSourceId,
                      })),
                    );
                  }),
                ),
              ),
            )
            .subscribe({
              next: (value) => {
                if (this.destroyed || this.loadSub !== sub) {
                  done();
                  return;
                }
                this.loadSub = undefined;
                this.sourceId = value.chosenSourceId;
                settled = true;
                if (this.cancelPending === done) this.cancelPending = undefined;
                resolve(value);
              },
              error: (err) => {
                if (this.loadSub !== sub) {
                  done();
                  return;
                }
                this.loadSub = undefined;
                settled = true;
                if (this.cancelPending === done) this.cancelPending = undefined;
                reject(err);
              },
            }),
        );
      });
      if (!data || this.destroyed || this.w.current()?.id !== householdId) return;
      const { inventory, items, assets, categories, groups, source } = data;
      this.inventory.set(inventory);
      this.items = items;
      this.assets = assets;
      this.categories = categories;
      this.groups = groups;
      this.itemToAdd = "";
      this.source.set(source);
      if (this.mode === "correct" && source) {
        this.date = source.snapshotDate;
        this.precision = source.datePrecision;
      }
      this.rows.set(
        buildEditorRows({
          mode: this.mode,
          source,
          items,
          assets,
          categories,
          groups,
          people: this.w.current()?.people ?? [],
          collator: this.collator,
        }),
      );
      this.baseline = this.fingerprint();
      this.ready.set(true);
    } catch (e) {
      if (!this.destroyed && this.w.current()?.id === householdId)
        this.error.set(message(e));
    } finally {
      if (!this.destroyed && !this.loadSub) this.busy.set(false);
    }
  }

  availableItems() {
    return this.items
      .filter(
        (item) =>
          !item.isRetired &&
          !this.rows().some((row) => !row.kind && row.id === item.id),
      )
      .sort((a, b) => this.collator.compare(a.name, b.name));
  }

  holderName(id: string) {
    return (
      (this.mode === "correct"
        ? this.source()?.people?.find((p) => p.personId === id)?.displayName
        : undefined) ??
      this.w.current()?.people.find((p) => p.id === id)?.displayName ??
      "Unknown holder"
    );
  }

  addItem() {
    if (!this.ready() || this.busy() || this.mode !== "correct") return;
    const item = this.availableItems().find(
      (row) => row.id === this.itemToAdd,
    );
    if (!item) return;
    this.rows.update((rows) => [
      ...rows,
      buildAddedItemRow(item, {
        categories: this.categories,
        groups: this.groups,
        holderName: (id) => this.holderName(id),
      }),
    ]);
    this.itemToAdd = "";
  }

  cancelAddition(id: string) {
    if (!this.busy())
      this.rows.update((rows) =>
        rows.filter((row) => !(row.id === id && row.added)),
      );
  }

  async save() {
    if (!this.ready() || this.busy()) return;
    this.saving.set(true);
    this.busy.set(true);
    this.error.set("");
    try {
      const request = buildSnapshotSaveRequest(this.mode, this.rows(), {
        date: this.date,
        precision: this.precision,
        sourceId: this.sourceId,
        sourceRevision: this.source()?.revision,
      });
      const householdId = this.w.current()!.id;
      const saved = await firstValueFrom(
        request.kind === "correct"
          ? this.snapshotsApi.correctValues(
              householdId,
              this.sourceId,
              request.body,
            )
          : request.kind === "next"
            ? this.snapshotsApi.createNext(householdId, request.body)
            : this.snapshotsApi.create(householdId, request.body),
      );
      this.baseline = this.fingerprint();
      this.saving.set(false);
      this.busy.set(false);
      await this.router.navigate(["/snapshots"], {
        queryParams: { snapshot: saved.id },
      });
    } catch (e) {
      this.error.set(message(e));
    } finally {
      this.saving.set(false);
      this.busy.set(false);
    }
  }
}
