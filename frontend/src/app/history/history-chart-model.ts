import { smoothPath } from "../shared/charts/smooth-path";
import { HistoryAmount, HistoryPoint, HistorySeries } from "./models";

export interface HistoryChartPoint {
  x: number;
  y: number;
  snapshotId: string;
  date: string;
  value: number;
  carried: number;
}

export interface HistoryChartLine {
  key: string;
  label: string;
  color: string;
  width: number;
  path: string;
  isolated: { x: number; y: number }[];
  points: HistoryChartPoint[];
}

export interface HistoryChartModel {
  lines: HistoryChartLine[];
  ticks: { y: number; label: string }[];
  dates: { x: number; label: string }[];
  hasValues: boolean;
}

export interface HistoryReading {
  lineKey: string;
  message: string;
  x: number;
  y: number;
}

export const HISTORY_CHART_WIDTH = 1000;
const height = 420;
const left = 88;
const right = 80;
const top = 25;
const bottom = 55;
const personColors = ["#ff7d77", "#b9e769", "#b9a0ff", "#ffad5e", "#57d5c5"];

const dateNumber = (date: string) => Date.parse(date + "T00:00:00Z");
const valid = (amount: HistoryAmount) =>
  amount.isComplete && amount.knownSubtotal !== null
    ? amount.knownSubtotal
    : null;

function assignPersonColor(
  personId: string,
  personColorById: Map<string, string>,
): string {
  let color = personColorById.get(personId);
  if (!color) {
    color = personColors[personColorById.size % personColors.length];
    personColorById.set(personId, color);
  }
  return color;
}

function sumInvestment(
  categories: HistoryPoint["categories"] | undefined,
  selected: Set<string>,
  currency: string,
): HistoryAmount {
  const rows = (categories ?? [])
    .filter((category) => selected.has(category.categoryId))
    .map((category) => category.amount);
  const known = rows.filter((row) => row.knownSubtotal !== null);
  return {
    currencyCode: currency,
    knownSubtotal:
      !categories || !selected.size
        ? null
        : !rows.length
          ? 0
          : !known.length
            ? null
            : known.reduce((sum, row) => sum + row.knownSubtotal!, 0),
    missingValueCount: rows.reduce(
      (sum, row) => sum + row.missingValueCount,
      0,
    ),
    missingRateCount: rows.reduce(
      (sum, row) => sum + row.missingRateCount,
      0,
    ),
    carriedEntryCount: rows.reduce(
      (sum, row) => sum + row.carriedEntryCount,
      0,
    ),
    isComplete:
      categories !== undefined &&
      selected.size > 0 &&
      rows.every((row) => row.isComplete),
  };
}

export function buildHistoryChart(
  report: HistorySeries | null,
  selectedIds: string[],
  currency: string,
  personColorById: Map<string, string>,
): HistoryChartModel | null {
  if (!report || !report.points.length) return null;
  const selected = new Set(selectedIds);
  const people = new Map<string, string>();
  for (const point of report.points)
    for (const person of point.people)
      if (
        person.categories.some((category) =>
          selected.has(category.categoryId),
        )
      )
        people.set(person.personId, person.displayName);

  const definitions: (Pick<
    HistoryChartLine,
    "key" | "label" | "color" | "width"
  > & {
    values: (number | null)[];
    amounts: HistoryAmount[];
  })[] = [
    {
      key: "investments",
      label: "Household investments",
      color: "#42c9ff",
      width: 3,
      amounts: report.points.map((point) =>
        sumInvestment(point.categories, selected, currency),
      ),
      values: [],
    },
    {
      key: "equity",
      label: "Financed equity",
      color: "#ffc35a",
      width: 2.7,
      amounts: report.points.map((point) => point.financedEquity),
      values: [],
    },
    {
      key: "net",
      label: "Household net position",
      color: "#ec8cda",
      width: 3.5,
      amounts: report.points.map((point) => point.netPosition),
      values: [],
    },
  ];
  [...people.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
    .forEach(([personId, name]) =>
      definitions.push({
        key: `person:${personId}`,
        label: `${name} investments`,
        color: assignPersonColor(personId, personColorById),
        width: 2.4,
        amounts: report.points.map((point) => {
          const person = point.people.find((row) => row.personId === personId);
          return sumInvestment(person?.categories, selected, currency);
        }),
        values: [],
      }),
    );

  for (const line of definitions) line.values = line.amounts.map(valid);
  const values = definitions
    .flatMap((line) => line.values)
    .filter((value): value is number => value !== null);
  const minimum = Math.min(0, ...values);
  const observedMaximum = Math.max(0, ...values);
  const maximum =
    observedMaximum === minimum
      ? minimum + 1
      : observedMaximum + (observedMaximum - minimum) * 0.1;
  const span = maximum - minimum;
  const minDate = dateNumber(report.from);
  const maxDate = Math.max(minDate + 86400000, dateNumber(report.to));
  const x = (date: string) =>
    left +
    ((dateNumber(date) - minDate) / (maxDate - minDate)) *
      (HISTORY_CHART_WIDTH - left - right);
  const y = (value: number) =>
    top + ((maximum - value) / span) * (height - top - bottom);
  const bucket = (date: string) => {
    const year = Number(date.slice(0, 4));
    const month = Number(date.slice(5, 7)) - 1;
    return Math.floor((year * 12 + month) / report.intervalMonths);
  };

  const lines: HistoryChartLine[] = definitions.map((line) => {
    const segments: { x: number; y: number }[][] = [];
    let previousBucket: number | null = null;
    const points: HistoryChartPoint[] = [];
    report.points.forEach((point, index) => {
      const value = line.values[index];
      const currentBucket = bucket(point.snapshotDate);
      if (value === null) {
        previousBucket = null;
        return;
      }
      const px = x(point.snapshotDate);
      const py = y(value);
      const segment = segments.at(-1);
      if (
        previousBucket !== null &&
        currentBucket - previousBucket <= 1 &&
        segment &&
        px > segment.at(-1)!.x
      )
        segment.push({ x: px, y: py });
      else segments.push([{ x: px, y: py }]);
      previousBucket = currentBucket;
      points.push({
        x: px,
        y: py,
        snapshotId: point.snapshotId,
        date: point.snapshotDate,
        value,
        carried: line.amounts[index].carriedEntryCount,
      });
    });
    return {
      key: line.key,
      label: line.label,
      color: line.color,
      width: line.width,
      path: segments.map(smoothPath).join(""),
      isolated: segments.filter((segment) => segment.length === 1).flat(),
      points,
    };
  });

  const ticks = Array.from({ length: 5 }, (_, index) => {
    const value = minimum + ((maximum - minimum) * index) / 4;
    return {
      y: y(value),
      label: new Intl.NumberFormat("en-GB", {
        notation: "compact",
        maximumFractionDigits: 1,
      }).format(value),
    };
  });
  const dates = Array.from({ length: 5 }, (_, index) => {
    const timestamp = minDate + ((maxDate - minDate) * index) / 4;
    return {
      x: left + ((HISTORY_CHART_WIDTH - left - right) * index) / 4,
      label: new Intl.DateTimeFormat("en-GB", {
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }).format(timestamp),
    };
  });
  return { lines, ticks, dates, hasValues: values.length > 0 };
}

export function formatHistoryReadingMessage(
  line: HistoryChartLine,
  point: HistoryChartPoint,
  currencyCode: string,
  formatMoney: (value: number, currency: string) => string,
): string {
  return `${line.label} · ${point.date} · ${formatMoney(point.value, currencyCode)}${point.carried ? ` · ${point.carried} carried` : ""}`;
}

export function findNearestHistoryPoint(
  event: MouseEvent,
  line: HistoryChartLine,
): HistoryChartPoint | null {
  const svg =
    (event.currentTarget as SVGElement).tagName === "svg"
      ? (event.currentTarget as SVGSVGElement)
      : (event.currentTarget as SVGElement).ownerSVGElement;
  const bounds = svg?.getBoundingClientRect();
  if (!bounds?.width || !line.points.length) return null;
  const x =
    ((event.clientX - bounds.left) * HISTORY_CHART_WIDTH) / bounds.width;
  return line.points.reduce((nearest, point) =>
    Math.abs(point.x - x) < Math.abs(nearest.x - x) ? point : nearest,
  );
}

export function computeHoveredReading(
  event: MouseEvent,
  plot: HistoryChartModel,
  currencyCode: string,
  formatMoney: (value: number, currency: string) => string,
): HistoryReading | null {
  const svg = event.currentTarget as SVGSVGElement;
  const matrix = svg.getScreenCTM();
  if (!matrix) return null;
  const candidates: { line: HistoryChartLine; distance: number }[] = [];
  for (const line of plot.lines) {
    const path = [...svg.querySelectorAll<SVGPathElement>(".current-line")].find(
      (item) => item.dataset["key"] === line.key,
    );
    let distance = Infinity;
    if (path) {
      // Sample the rendered curve in screen pixels so SVG scaling and smoothing
      // are both included in hit testing. Isolated readings are checked below.
      const length = path.getTotalLength();
      for (
        let offset = 0;
        offset <= length;
        offset += Math.max(1, length / 600)
      ) {
        const point = path.getPointAtLength(offset).matrixTransform(matrix);
        distance = Math.min(
          distance,
          Math.hypot(point.x - event.clientX, point.y - event.clientY),
        );
      }
    }
    for (const point of line.points) {
      const screen = new DOMPoint(point.x, point.y).matrixTransform(matrix);
      distance = Math.min(
        distance,
        Math.hypot(screen.x - event.clientX, screen.y - event.clientY),
      );
    }
    candidates.push({ line, distance });
  }
  candidates.sort((a, b) => a.distance - b.distance);
  const nearest = candidates[0];
  if (!nearest || nearest.distance > 10) return null;
  const matches = candidates.filter(
    (candidate) => candidate.distance <= nearest.distance + 1,
  );
  const readings = matches.map(({ line }) => ({
    line,
    point: findNearestHistoryPoint(event, line)!,
  }));
  return {
    lineKey: nearest.line.key,
    x: Math.max(8, Math.min(event.clientX + 14, window.innerWidth - 8)),
    y: Math.max(8, Math.min(event.clientY + 14, window.innerHeight - 8)),
    message: readings
      .map(({ line, point }) =>
        formatHistoryReadingMessage(line, point, currencyCode, formatMoney),
      )
      .join("\n"),
  };
}
