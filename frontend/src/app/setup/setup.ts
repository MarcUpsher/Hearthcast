import { money, currencySymbol } from "../core/money";
import { defaultCurrency } from "../core/location-options";
import {
  Component,
  DestroyRef,
  TemplateRef,
  effect,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatInputModule } from "@angular/material/input";
import { MatSelectModule } from "@angular/material/select";
import { MatSortModule, Sort } from "@angular/material/sort";
import {
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from "@angular/material/dialog";
import {
  Subscription,
  firstValueFrom,
  forkJoin,
  map,
  of,
  switchMap,
} from "rxjs";
import { SetupApi } from "./setup-api";
import { Category, Group, Item, Asset, Person } from "./models";
import { Workspace } from "../core/workspace";
import { SnapshotActivity } from "../snapshots/models";
import { message } from "../core/api-errors";
import { SetupForm } from "./setup-form";
import {
  SetupField,
  SetupKind,
  SetupRow,
  buildSetupFormSpec,
  buildSetupSaveRequest,
  parseSetupShares,
} from "./setup-form-model";
import {
  describeSetupPresence,
  filterAndSortSetupRows,
  findAssetActivity,
  findBalanceActivity,
  findItemActivity,
  formatActivityDate,
} from "./setup-table-model";

@Component({
  imports: [
    FormsModule,
    MatDialogModule,
    MatButtonModule,
    MatInputModule,
    MatSelectModule,
    MatSortModule,
    SetupForm,
  ],
  templateUrl: "setup.html",
})
export class Setup {
  readonly money = money;
  readonly currencySymbol = currencySymbol;
  currencyCode() {
    return String(this.value["currencyCode"] ?? "");
  }
  readonly w = inject(Workspace);
  private readonly setupApi = inject(SetupApi);
  private readonly dialogs = inject(MatDialog);
  private editor?: MatDialogRef<unknown, boolean>;
  private readonly editPanel =
    viewChild.required<TemplateRef<unknown>>("editPanel");
  editing = false;
  readonly categories = signal<Category[]>([]);
  readonly groups = signal<Group[]>([]);
  readonly items = signal<Item[]>([]);
  readonly assets = signal<Asset[]>([]);
  readonly activity = signal<SnapshotActivity | null>(null);
  readonly activityError = signal("");
  readonly activityLoading = signal(false);
  historyFilter = "all";
  holderFilter = "";
  itemSort: Sort = { active: "", direction: "" };
  assetSort: Sort = { active: "name", direction: "asc" };
  private readonly collator = new Intl.Collator("en", {
    numeric: true,
    sensitivity: "base",
  });
  readonly formError = signal("");
  readonly error = signal("");
  readonly busy = signal(false);
  tab = "people";
  search = "";
  status = "active";
  title = "";
  fields: SetupField[] = [];
  value: Record<string, unknown> = {};
  kind: SetupKind = "household";
  path = "";
  method: "POST" | "PUT" = "POST";
  association = false;
  financed = false;
  private loadSub?: Subscription;
  private activitySub?: Subscription;
  private cancelLoadPending?: () => void;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.cancelLoads();
      this.editor?.close();
    });
    effect(() => {
      const id = this.w.current()?.id;
      this.editor?.close();
      this.title = "";
      this.editing = false;
      this.historyFilter = "all";
      this.holderFilter = "";
      this.activity.set(null);
      this.cancelLoads();
      if (id) void this.load();
    });
  }

  private cancelLoads() {
    this.loadSub?.unsubscribe();
    this.loadSub = undefined;
    this.activitySub?.unsubscribe();
    this.activitySub = undefined;
    const settle = this.cancelLoadPending;
    this.cancelLoadPending = undefined;
    settle?.();
  }

  load(): Promise<void> {
    this.cancelLoads();
    const householdId = this.w.current()?.id;
    if (!householdId) return Promise.resolve();
    this.loadActivity(householdId);
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (this.cancelLoadPending === done) this.cancelLoadPending = undefined;
        resolve();
      };
      this.cancelLoadPending = done;
      const sub = new Subscription();
      this.loadSub = sub;
      sub.add(
        forkJoin([
          this.setupApi.getCategories(householdId),
          this.setupApi.getTrackedItems(householdId),
          this.setupApi.getFinancedAssets(householdId),
        ])
          .pipe(
            switchMap(([categories, items, assets]) =>
              (categories.length
                ? forkJoin(
                    categories.map((c) =>
                      this.setupApi.getGroups(householdId, c.id),
                    ),
                  ).pipe(map((lists) => lists.flat()))
                : of([] as Group[])
              ).pipe(map((groups) => ({ categories, items, assets, groups }))),
            ),
          )
          .subscribe({
            next: ({ categories, items, assets, groups }) => {
              if (this.destroyed || this.loadSub !== sub) {
                done();
                return;
              }
              this.loadSub = undefined;
              this.categories.set(categories);
              this.items.set(items);
              this.assets.set(assets);
              this.groups.set(groups);
              this.error.set("");
              done();
            },
            error: (e) => {
              if (this.loadSub === sub) {
                this.loadSub = undefined;
                this.error.set(message(e));
              }
              done();
            },
          }),
      );
    });
  }

  private loadActivity(householdId: string) {
    this.activitySub?.unsubscribe();
    this.activityLoading.set(true);
    this.activityError.set("");
    const sub = new Subscription();
    this.activitySub = sub;
    sub.add(
      this.setupApi.getSnapshotActivity(householdId).subscribe({
        next: (result) => {
          if (this.destroyed || this.activitySub !== sub) return;
          this.activitySub = undefined;
          this.activity.set(result);
          this.activityLoading.set(false);
        },
        error: (e) => {
          if (this.destroyed || this.activitySub !== sub) return;
          this.activitySub = undefined;
          this.activity.set(null);
          this.historyFilter = "all";
          this.activityError.set(message(e));
          this.activityLoading.set(false);
        },
      }),
    );
  }

  activityDate(
    date: string | null | undefined,
    precision: number | null | undefined,
  ) {
    return formatActivityDate(date, precision);
  }

  itemActivity(id: string) {
    return findItemActivity(this.activity(), id);
  }

  assetActivity(id: string) {
    return findAssetActivity(this.activity(), id);
  }

  balanceActivity(id: string, balance: number) {
    return findBalanceActivity(this.activity(), id, balance);
  }

  setSort(sort: Sort, asset = false) {
    if (asset) this.assetSort = sort;
    else this.itemSort = sort;
  }

  presence(id: string, asset = false) {
    return describeSetupPresence(
      this.activity(),
      this.activityLoading(),
      id,
      asset,
    );
  }

  name(id: string, type = "person") {
    if (type === "person")
      return (
        this.w.current()?.people.find((p) => p.id === id)?.displayName ??
        "Unknown"
      );
    return (
      (type === "group" ? this.groups() : this.categories()).find(
        (p) => p.id === id,
      )?.name ?? "Unknown"
    );
  }

  groupName(id: string) {
    const g = this.groups().find((item) => item.id === id);
    return g ? this.name(g.categoryId, "category") + " / " + g.name : "Unknown";
  }

  filtered<T extends Item | Asset>(rows: T[], asset = false) {
    return filterAndSortSetupRows(rows, {
      asset,
      search: this.search,
      holderFilter: this.holderFilter,
      status: this.status,
      historyFilter: this.historyFilter,
      sort: asset ? this.assetSort : this.itemSort,
      activity: this.activity(),
      activityLoading: this.activityLoading(),
      personName: (id) => this.name(id),
      groupName: (id) => this.groupName(id),
      collator: this.collator,
    });
  }

  begin(kind: SetupKind, row?: SetupRow) {
    if (this.busy()) return;
    const previousEditor = this.editor;
    this.editor = undefined;
    previousEditor?.close();
    const spec = buildSetupFormSpec(kind, row, {
      householdPath: (suffix) => this.w.path(suffix),
      categories: this.categories(),
      groups: this.groups(),
      people: this.w.current()?.people ?? [],
      groupName: (id) => this.groupName(id),
    });
    this.formError.set("");
    this.editing = spec.editing;
    this.kind = spec.kind;
    this.method = spec.method;
    this.path = spec.path;
    this.title = spec.title;
    this.association = spec.association;
    this.financed = spec.financed;
    this.fields = spec.fields;
    this.value = spec.value;
    if (row) this.openEditor();
  }

  fieldSelectionChanged(key: string, value: string) {
    if (key === "countryCode")
      this.value["currencyCode"] = defaultCurrency(value);
  }

  private openEditor() {
    const editor = this.dialogs.open<unknown, unknown, boolean>(
      this.editPanel(),
      {
        position: { right: "0", top: "0" },
        width: this.financed ? "640px" : "480px",
        maxWidth: "100vw",
        height: "100dvh",
        maxHeight: "100dvh",
        panelClass: "edit-sidebar",
        autoFocus: "first-tabbable",
      },
    );
    this.editor = editor;
    editor.afterClosed().subscribe(() => {
      if (this.editor === editor) {
        this.editor = undefined;
        this.title = "";
        this.editing = false;
        this.formError.set("");
      }
    });
  }

  cancel() {
    if (this.busy()) return;
    if (this.editor) this.editor.close();
    else this.title = "";
  }

  shares(prefix: string) {
    return parseSetupShares(prefix, this.value, this.w.current()?.people ?? []);
  }

  async save() {
    if (this.busy()) return;
    const editor = this.editor;
    const householdId = this.w.current()?.id;
    this.busy.set(true);
    this.formError.set("");
    if (editor) editor.disableClose = true;
    try {
      const { path, body } = buildSetupSaveRequest(
        {
          kind: this.kind,
          method: this.method,
          path: this.path,
          fields: this.fields,
          association: this.association,
          financed: this.financed,
        },
        this.value,
        this.w.current()?.people ?? [],
        (suffix) => this.w.path(suffix),
      );
      this.path = path;
      const result = await firstValueFrom(
        this.setupApi.save(this.method, this.path, body),
      );
      editor?.close(true);
      if (householdId !== this.w.current()?.id) return;
      if (!editor) this.title = "";
      if (this.kind === "household" || this.kind === "person")
        await this.w.load(this.kind === "household" ? result.id : undefined);
      else await this.load();
    } catch (e) {
      if (householdId === this.w.current()?.id) this.formError.set(message(e));
    } finally {
      this.busy.set(false);
      if (editor) editor.disableClose = false;
    }
  }

  async retire(row: Item | Asset, asset = false) {
    this.busy.set(true);
    try {
      await firstValueFrom(
        this.setupApi.setRetirement(
          this.w.current()!.id,
          asset ? "financed-assets" : "tracked-items",
          row.id,
          !row.isRetired,
        ),
      );
      await this.load();
    } catch (e) {
      this.error.set(message(e));
    } finally {
      this.busy.set(false);
    }
  }

  async remove(p: Person) {
    if (!confirm("Remove " + p.displayName + " from this household?")) return;
    this.busy.set(true);
    try {
      await firstValueFrom(
        this.setupApi.removePerson(this.w.current()!.id, p.id),
      );
      await this.w.load();
    } catch (e) {
      this.error.set(message(e));
    } finally {
      this.busy.set(false);
    }
  }
}
