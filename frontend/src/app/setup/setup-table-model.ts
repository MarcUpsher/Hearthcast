import { formatDate } from "@angular/common";
import { Sort } from "@angular/material/sort";
import { SnapshotActivity } from "../snapshots/models";
import { Asset, Item } from "./models";

export function formatActivityDate(
  date: string | null | undefined,
  precision: number | null | undefined,
): string {
  return date
    ? formatDate(
        date + "T00:00:00Z",
        precision === 2 ? "MMMM yyyy" : "d MMM yyyy",
        "en",
        "UTC",
      )
    : "No confirmed reading";
}

export function findItemActivity(activity: SnapshotActivity | null, id: string) {
  return activity?.items.find((i) => i.trackedItemId === id);
}

export function findAssetActivity(activity: SnapshotActivity | null, id: string) {
  return activity?.financedAssets.find((a) => a.financedAssetId === id);
}

export function findBalanceActivity(
  activity: SnapshotActivity | null,
  id: string,
  balance: number,
) {
  return findAssetActivity(activity, id)?.balances.find(
    (b) => b.balance === balance,
  );
}

export function describeSetupPresence(
  activity: SnapshotActivity | null,
  activityLoading: boolean,
  id: string,
  asset: boolean,
): string {
  if (!activity) return activityLoading ? "Loading…" : "Unavailable";
  const row = asset
    ? findAssetActivity(activity, id)
    : findItemActivity(activity, id);
  if (!row) return "Never recorded";
  if (!row.presentInLatestSnapshot) return "Not present";
  if (asset)
    return findAssetActivity(activity, id)?.hasCarriedValuesInLatestSnapshot
      ? "Present · includes carried values"
      : "Present";
  const origin = findItemActivity(activity, id)?.latestValueOrigin;
  return origin === 3
    ? "Present · carried forward"
    : origin === 2
      ? "Present · confirmed"
      : "Present · unrecorded";
}

export interface SetupFilterSortOptions {
  asset: boolean;
  search: string;
  holderFilter: string;
  status: string;
  historyFilter: string;
  sort: Sort;
  activity: SnapshotActivity | null;
  activityLoading: boolean;
  personName: (id: string) => string;
  groupName: (id: string) => string;
  collator: Intl.Collator;
}

function getSortValue(
  row: Item | Asset,
  column: string,
  opts: SetupFilterSortOptions,
): string | number | null {
  switch (column) {
    case "name":
      return row.name;
    case "group":
      return opts.groupName(row.groupId);
    case "holder":
      return opts.personName((row as Item).holderPersonId);
    case "currency":
      return row.currencyCode;
    case "household":
      return row.includeInHousehold ? "Included" : "Individual only";
    case "checklist":
      return row.isRetired ? "Retired" : "Active";
    case "presence":
      return opts.activity
        ? describeSetupPresence(
            opts.activity,
            opts.activityLoading,
            row.id,
            opts.asset,
          )
        : null;
    case "confirmed":
      return findItemActivity(opts.activity, row.id)?.lastConfirmedDate ?? null;
    case "originalLoan":
      return (row as Asset).originalLoanAmount;
    case "valuationConfirmed":
      return (
        findBalanceActivity(opts.activity, row.id, 1)?.lastConfirmedDate ?? null
      );
    case "loanConfirmed":
      return (
        findBalanceActivity(opts.activity, row.id, 2)?.lastConfirmedDate ?? null
      );
    case "withdrawalConfirmed":
      return (row as Asset).hasWithdrawalFacility
        ? (findBalanceActivity(opts.activity, row.id, 3)?.lastConfirmedDate ??
            null)
        : null;
    default:
      return null;
  }
}

export function filterAndSortSetupRows<T extends Item | Asset>(
  rows: T[],
  opts: SetupFilterSortOptions,
): T[] {
  const searchLower = opts.search.toLowerCase();
  const filtered = rows.filter(
    (r) =>
      [
        r.name,
        ...("holderPersonId" in r
          ? [r.institutionName ?? "", r.fundName ?? ""]
          : []),
      ]
        .join(" ")
        .toLowerCase()
        .includes(searchLower) &&
      (!opts.holderFilter ||
        (opts.asset
          ? "owners" in r &&
            r.owners.some((owner) => owner.personId === opts.holderFilter)
          : "holderPersonId" in r && r.holderPersonId === opts.holderFilter)) &&
      (opts.status === "all" || r.isRetired === (opts.status === "retired")) &&
      (opts.historyFilter === "all" ||
        (opts.asset
          ? findAssetActivity(opts.activity, r.id)
          : findItemActivity(opts.activity, r.id)
        )?.presentInLatestSnapshot === true),
  );
  const sort = opts.sort;
  if (!opts.asset && !sort.active) {
    return filtered.sort(
      (a, b) =>
        opts.collator.compare(
          opts.personName((a as Item).holderPersonId),
          opts.personName((b as Item).holderPersonId),
        ) ||
        opts.collator.compare(
          opts.groupName(a.groupId),
          opts.groupName(b.groupId),
        ) ||
        (
          findItemActivity(opts.activity, b.id)?.lastConfirmedDate ?? ""
        ).localeCompare(
          findItemActivity(opts.activity, a.id)?.lastConfirmedDate ?? "",
        ) ||
        Number(a.isRetired) - Number(b.isRetired) ||
        opts.collator.compare(a.name, b.name) ||
        a.id.localeCompare(b.id),
    );
  }
  if (!sort.direction) return filtered;
  return filtered.sort((a, b) => {
    const left = getSortValue(a, sort.active, opts);
    const right = getSortValue(b, sort.active, opts);
    // Unknown dates/values always follow known ones, in either direction.
    if (left == null)
      return right == null ? opts.collator.compare(a.name, b.name) : 1;
    if (right == null) return -1;
    const compared =
      typeof left === "number" && typeof right === "number"
        ? left - right
        : opts.collator.compare(String(left), String(right));
    return (
      (sort.direction === "asc" ? compared : -compared) ||
      opts.collator.compare(a.name, b.name) ||
      a.id.localeCompare(b.id)
    );
  });
}
