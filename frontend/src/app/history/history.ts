import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { MatButtonModule } from "@angular/material/button";
import { MatFormFieldModule } from "@angular/material/form-field";
import { MatInputModule } from "@angular/material/input";
import { MatSelectModule } from "@angular/material/select";
import { Subscription, of, switchMap } from "rxjs";
import { HistoryApi } from "./history-api";
import { SnapshotsApi } from "../snapshots/snapshots-api";
import { HistorySeries } from "./models";
import { Inventory } from "../snapshots/models";
import { Workspace } from "../core/workspace";
import { message } from "../core/api-errors";
import { money } from "../core/money";
import { HistoryChart } from "./history-chart";
import {
  HistoryChartModel,
  HistoryReading,
  buildHistoryChart,
  computeHoveredReading,
} from "./history-chart-model";

const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

@Component({
  imports: [
    FormsModule,
    RouterLink,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    HistoryChart,
  ],
  templateUrl: "history.html",
  styleUrl: "history.scss",
})
export class History {
  private readonly snapshotsApi = inject(SnapshotsApi);
  private readonly historyApi = inject(HistoryApi);
  private readonly router = inject(Router);
  private readonly chartView = viewChild(HistoryChart);

  readonly w = inject(Workspace);
  readonly inventory = signal<Inventory[]>([]);
  readonly report = signal<HistorySeries | null>(null);
  readonly busy = signal(false);
  readonly error = signal("");
  from = "";
  to = today();
  interval = 6;
  currency = "ZAR";
  readonly investmentCategories = signal<string[]>([]);
  private categoriesInitialized = false;
  private requestSub?: Subscription;
  private cancelPending?: () => void;
  private destroyed = false;
  private personColorById = new Map<string, string>();
  private animationTimer: ReturnType<typeof setTimeout> | undefined;
  readonly outgoing = signal<HistoryChartModel | null>(null);
  readonly chart = computed(() =>
    buildHistoryChart(
      this.report(),
      this.investmentCategories(),
      this.currency,
      this.personColorById,
    ),
  );
  private readonly fallbackHover = signal<HistoryReading | null>(null);
  readonly hoveredReading = computed(
    () => this.chartView()?.hoveredReading() ?? this.fallbackHover(),
  );
  readonly categoryOptions = computed(() => {
    const categories = new Map<string, string>();
    for (const point of this.report()?.points ?? [])
      for (const category of point.categories)
        if (category.financialType === 1)
          categories.set(category.categoryId, category.categoryName);
    return [...categories]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  readonly money = money;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.cancelRequest();
      clearTimeout(this.animationTimer);
    });
    effect(() => {
      const householdId = this.w.current()?.id;
      this.cancelRequest();
      untracked(() => this.chartView()?.clearHover());
      this.report.set(null);
      this.inventory.set([]);
      this.personColorById.clear();
      this.categoriesInitialized = false;
      this.investmentCategories.set([]);
      if (householdId) void this.initialize(householdId);
    });
  }

  private cancelRequest() {
    this.requestSub?.unsubscribe();
    this.requestSub = undefined;
    const settle = this.cancelPending;
    this.cancelPending = undefined;
    settle?.();
  }

  initialize(householdId: string): Promise<void> {
    this.cancelRequest();
    this.busy.set(true);
    this.error.set("");
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (this.cancelPending === done) this.cancelPending = undefined;
        resolve();
      };
      this.cancelPending = done;
      const sub = new Subscription();
      this.requestSub = sub;
      sub.add(
        this.snapshotsApi.list(householdId).subscribe({
          next: (inventory) => {
            if (this.destroyed || this.requestSub !== sub) {
              done();
              return;
            }
            this.inventory.set(inventory);
            if (inventory.length) {
              this.from = inventory.reduce(
                (earliest, row) =>
                  row.snapshotDate < earliest ? row.snapshotDate : earliest,
                inventory[0].snapshotDate,
              );
              this.requestSub = undefined;
              this.cancelPending = undefined;
              void this.load().then(done);
            } else {
              this.requestSub = undefined;
              this.busy.set(false);
              done();
            }
          },
          error: (error) => {
            if (this.requestSub === sub) {
              this.requestSub = undefined;
              this.error.set(message(error));
              this.busy.set(false);
            }
            done();
          },
        }),
      );
    });
  }

  load(): Promise<void> {
    this.cancelRequest();
    this.chartView()?.clearHover();
    this.busy.set(false);
    this.error.set("");
    const householdId = this.w.current()?.id;
    if (!householdId) return Promise.resolve();
    if (!this.from || !this.to) {
      this.error.set("Select both a start and end date.");
      return Promise.resolve();
    }
    if (this.from > this.to) {
      this.error.set("The start date must be on or before the end date.");
      return Promise.resolve();
    }
    this.busy.set(true);
    const params = {
      from: this.from,
      to: this.to,
      intervalMonths: this.interval,
      currency: this.currency,
    };
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (this.cancelPending === done) this.cancelPending = undefined;
        resolve();
      };
      this.cancelPending = done;
      const sub = new Subscription();
      this.requestSub = sub;
      sub.add(
        this.historyApi
          .getSeries(householdId, params)
          .pipe(
            switchMap((report) => {
              if (
                report.availableCurrencies.length &&
                !report.availableCurrencies.includes(this.currency)
              ) {
                this.currency = report.availableCurrencies[0];
                return this.historyApi.getSeries(householdId, {
                  ...params,
                  currency: this.currency,
                });
              }
              return of(report);
            }),
          )
          .subscribe({
            next: (report) => {
              if (this.destroyed || this.requestSub !== sub) {
                done();
                return;
              }
              this.requestSub = undefined;
              this.outgoing.set(this.chart());
              this.report.set(report);
              if (!this.categoriesInitialized) {
                this.investmentCategories.set(
                  this.categoryOptions()
                    .filter((category) => /invest/i.test(category.name))
                    .map((category) => category.id),
                );
                this.categoriesInitialized = true;
              }
              clearTimeout(this.animationTimer);
              this.animationTimer = setTimeout(() => this.outgoing.set(null), 450);
              this.busy.set(false);
              done();
            },
            error: (error) => {
              if (this.requestSub === sub) {
                this.requestSub = undefined;
                this.error.set(message(error));
                this.busy.set(false);
              }
              done();
            },
          }),
      );
    });
  }

  categoriesChanged(ids: string[]) {
    this.investmentCategories.set(ids);
    this.outgoing.set(null);
    this.chartView()?.clearHover();
  }

  hoverChart(event: MouseEvent) {
    const view = this.chartView();
    if (view) {
      view.hoverChart(event);
      return;
    }
    const plot = this.chart();
    const series = this.report();
    this.fallbackHover.set(
      plot && series
        ? computeHoveredReading(event, plot, series.currencyCode, this.money)
        : null,
    );
  }

  openSnapshot(snapshotId: string) {
    void this.router.navigate(["/snapshots"], {
      queryParams: { snapshot: snapshotId },
    });
  }
}
