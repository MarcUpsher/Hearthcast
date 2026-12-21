import {
  Component,
  ElementRef,
  afterRenderEffect,
  input,
  output,
  signal,
  viewChild,
} from "@angular/core";
import { money } from "../core/money";
import { HistorySeries } from "./models";
import {
  HistoryChartLine,
  HistoryChartModel,
  HistoryChartPoint,
  HistoryReading,
  computeHoveredReading,
  findNearestHistoryPoint,
  formatHistoryReadingMessage,
} from "./history-chart-model";

@Component({
  selector: "app-history-chart",
  templateUrl: "history-chart.html",
  styleUrl: "history-chart.scss",
})
export class HistoryChart {
  readonly series = input.required<HistorySeries>();
  readonly plot = input.required<HistoryChartModel>();
  readonly outgoing = input<HistoryChartModel | null>(null);
  readonly hasInvestmentCategories = input(true);
  readonly openSnapshot = output<string>();

  readonly hoveredReading = signal<HistoryReading | null>(null);
  readonly money = money;

  private readonly popup = viewChild<ElementRef<HTMLElement>>("readingPopup");

  constructor() {
    afterRenderEffect(() => {
      const reading = this.hoveredReading();
      const element = this.popup()?.nativeElement;
      if (!reading || !element) return;
      const bounds = element.getBoundingClientRect();
      const x = Math.max(
        8,
        Math.min(reading.x, window.innerWidth - bounds.width - 8),
      );
      const y = Math.max(
        8,
        Math.min(reading.y, window.innerHeight - bounds.height - 8),
      );
      if (x !== reading.x || y !== reading.y)
        this.hoveredReading.set({ ...reading, x, y });
    });
  }

  clearHover() {
    this.hoveredReading.set(null);
  }

  hoverChart(event: MouseEvent) {
    this.hoveredReading.set(
      computeHoveredReading(
        event,
        this.plot(),
        this.series().currencyCode,
        this.money,
      ),
    );
  }

  focusReading(
    event: FocusEvent,
    line: HistoryChartLine,
    point: HistoryChartPoint,
  ) {
    const bounds = (event.currentTarget as SVGElement).getBoundingClientRect();
    this.hoveredReading.set({
      lineKey: line.key,
      x: Math.max(8, Math.min(bounds.right + 14, window.innerWidth - 8)),
      y: Math.max(8, Math.min(bounds.top + 14, window.innerHeight - 8)),
      message: formatHistoryReadingMessage(
        line,
        point,
        this.series().currencyCode,
        this.money,
      ),
    });
  }

  openReading(event: MouseEvent) {
    if ((event.target as Element).closest("a")) return;
    const line = this.plot().lines.find(
      (item) => item.key === this.hoveredReading()?.lineKey,
    );
    if (!line) return;
    const point = findNearestHistoryPoint(event, line);
    if (point) this.openSnapshot.emit(point.snapshotId);
  }
}
