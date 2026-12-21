import { Asset, Category, Group, Item, Person } from "../setup/models";
import { Snapshot } from "./models";

export type CaptureMode = "next" | "new" | "correct";

export interface Entry {
  added?: boolean;
  allocationDescription?: string;
  id: string;
  name: string;
  currency: string;
  kind?: number;
  mode: string;
  amount: string;
  previous: number | null;
  confirmed: string | null;
  personKey?: string;
  personName?: string;
  categoryId?: string;
  categoryName?: string;
  groupId?: string;
  groupName?: string;
  itemName?: string;
  institutionName?: string | null;
  fundName?: string | null;
}

export interface GroupedEditorPerson {
  key: string;
  name: string;
  categories: {
    key: string;
    name: string;
    groups: {
      key: string;
      name: string;
      rows: Entry[];
    }[];
  }[];
}

export function groupEditorRows(
  rows: Entry[],
  collator: Intl.Collator,
): GroupedEditorPerson[] {
  const people = new Map<
    string,
    {
      key: string;
      name: string;
      categories: Map<
        string,
        {
          key: string;
          name: string;
          groups: Map<string, { key: string; name: string; rows: Entry[] }>;
        }
      >;
    }
  >();
  for (const row of rows) {
    const key = row.personKey ?? "unknown";
    let person = people.get(key);
    if (!person) {
      person = {
        key,
        name: row.personName ?? "Unknown holder",
        categories: new Map(),
      };
      people.set(key, person);
    }
    const categoryKey = JSON.stringify([row.categoryId, row.categoryName]);
    let category = person.categories.get(categoryKey);
    if (!category) {
      category = {
        key: categoryKey,
        name: row.categoryName ?? "Unknown category",
        groups: new Map(),
      };
      person.categories.set(categoryKey, category);
    }
    const groupKey = JSON.stringify([row.groupId, row.groupName]);
    let group = category.groups.get(groupKey);
    if (!group) {
      group = {
        key: groupKey,
        name: row.groupName ?? "Unknown group",
        rows: [],
      };
      category.groups.set(groupKey, group);
    }
    group.rows.push(row);
  }
  const compare = (
    a: { name: string; key: string },
    b: { name: string; key: string },
  ) => collator.compare(a.name, b.name) || a.key.localeCompare(b.key);
  return [...people.values()].sort(compare).map((person) => ({
    key: person.key,
    name: person.name,
    categories: [...person.categories.values()]
      .sort(compare)
      .map((category) => ({
        key: category.key,
        name: category.name,
        groups: [...category.groups.values()].sort(compare).map((group) => ({
          ...group,
          rows: group.rows.sort(
            (a, b) =>
              collator.compare(a.itemName ?? a.name, b.itemName ?? b.name) ||
              a.id.localeCompare(b.id) ||
              (a.kind ?? 0) - (b.kind ?? 0),
          ),
        })),
      })),
  }));
}

export function buildEditorRows(ctx: {
  mode: CaptureMode;
  source: Snapshot | null;
  items: Item[];
  assets: Asset[];
  categories: Category[];
  groups: Group[];
  people: Person[];
  collator: Intl.Collator;
}): Entry[] {
  const { mode, source, items, assets, categories, groups, people, collator } =
    ctx;
  const rows: Entry[] = [];
  const person = (id: string, saved = false) => {
    if (saved) {
      const p = source?.people.find((row) => row.id === id);
      return {
        personKey: p?.personId ?? id,
        personName: p?.displayName ?? "Unknown holder",
      };
    }
    const p = people.find((row) => row.id === id);
    return {
      personKey: id,
      personName: p?.displayName ?? "Unknown holder",
    };
  };
  const category = (groupId: string) => {
    const group = groups.find((g) => g.id === groupId);
    const found = categories.find((c) => c.id === group?.categoryId);
    return {
      categoryId: found?.id,
      categoryName: found?.name,
      groupId,
      groupName: group?.name,
    };
  };
  const selected =
    mode === "correct"
      ? (source?.itemSnapshots ?? []).map((i) => ({
          id: i.trackedItemId,
          name: i.itemName,
          institutionName: i.institutionName,
          fundName: i.fundName,
          currencyCode: i.currencyCode,
          ...person(i.holderSnapshotPersonId, true),
          categoryId: i.categoryId,
          categoryName: i.categoryName,
          groupId: i.groupId,
          groupName: i.groupName,
        }))
      : items
          .filter((i) => !i.isRetired)
          .map((i) => ({
            ...i,
            ...person(i.holderPersonId),
            ...category(i.groupId),
          }));
  for (const i of selected) {
    const old = source?.itemSnapshots.find((v) => v.trackedItemId === i.id);
    rows.push({
      id: i.id,
      name: i.name,
      currency: i.currencyCode,
      mode: mode === "new" ? "clear" : "keep",
      amount: old?.amount == null ? "" : String(old.amount),
      previous: old?.amount ?? null,
      confirmed: old?.lastConfirmedDate ?? null,
      personKey: i.personKey,
      personName: i.personName,
      categoryId: i.categoryId,
      categoryName: i.categoryName,
      groupId: i.groupId,
      groupName: i.groupName,
      itemName: i.name,
      institutionName: i.institutionName,
      fundName: i.fundName,
    });
  }
  const selectedAssets =
    mode === "correct"
      ? (source?.financedAssetSnapshots ?? []).map((a) => ({
          id: a.financedAssetId,
          name: a.assetName,
          currencyCode: a.currencyCode,
          hasWithdrawalFacility: a.hasWithdrawalFacility,
          ownerPeople: a.owners.map((o) => person(o.snapshotPersonId, true)),
          categoryId: a.categoryId,
          categoryName: a.categoryName,
          groupId: a.groupId,
          groupName: a.groupName,
        }))
      : assets
          .filter((a) => !a.isRetired)
          .map((a) => ({
            ...a,
            ownerPeople: a.owners.map((o) => person(o.personId)),
            ...category(a.groupId),
          }));
  for (const a of selectedAssets) {
    const owners = [...a.ownerPeople].sort(
      (x, y) =>
        collator.compare(x.personName, y.personName) ||
        x.personKey.localeCompare(y.personKey),
    );
    const personKey =
      owners.length === 1
        ? owners[0].personKey
        : "owners:" +
          owners
            .map((o) => o.personKey)
            .sort()
            .join("|");
    const personName =
      owners.map((o) => o.personName).join(" & ") +
      (owners.length > 1 ? " (joint)" : "");
    const old = source?.financedAssetSnapshots.find(
      (v) => v.financedAssetId === a.id,
    );
    for (const [kind, key, label] of [
      [1, "currentValuation", "Valuation"],
      [2, "outstandingLoanBalance", "Outstanding loan"],
      [3, "availableToWithdraw", "Available to withdraw"],
    ] as const) {
      if (kind === 3 && !a.hasWithdrawalFacility) continue;
      const value = old?.[key] ?? null;
      rows.push({
        id: a.id,
        kind,
        name: a.name + " · " + label,
        currency: a.currencyCode,
        mode: mode === "new" ? "clear" : "keep",
        amount: value == null ? "" : String(value),
        previous: value,
        confirmed: null,
        personKey,
        personName,
        categoryId: a.categoryId,
        categoryName: a.categoryName,
        groupId: a.groupId,
        groupName: a.groupName,
        itemName: a.name,
      });
    }
  }
  return rows;
}

export function buildAddedItemRow(
  item: Item,
  ctx: {
    categories: Category[];
    groups: Group[];
    holderName: (id: string) => string;
  },
): Entry {
  const group = ctx.groups.find((row) => row.id === item.groupId);
  const category = ctx.categories.find((row) => row.id === group?.categoryId);
  return {
    id: item.id,
    name: item.name,
    itemName: item.name,
    currency: item.currencyCode,
    personKey: item.holderPersonId,
    personName: ctx.holderName(item.holderPersonId),
    groupId: item.groupId,
    groupName: group?.name,
    categoryId: category?.id,
    categoryName: category?.name,
    institutionName: item.institutionName,
    fundName: item.fundName,
    mode: "record",
    amount: "",
    previous: null,
    confirmed: null,
    added: true,
    allocationDescription: item.includeInHousehold
      ? "Household: " +
        item.allocations
          .map(
            (share) =>
              ctx.holderName(share.personId) +
              " " +
              share.shareBasisPoints / 100 +
              "%",
          )
          .join(", ")
      : "Individual only",
  };
}

export function buildSnapshotSaveRequest(
  mode: CaptureMode,
  rows: Entry[],
  ctx: {
    date: string;
    precision: number;
    sourceId: string;
    sourceRevision?: string;
  },
): { kind: CaptureMode; body: Record<string, unknown> } {
  const addedItems: { trackedItemId: string; amount: number | null }[] = [];
  const values: { trackedItemId: string; amount: number | null }[] = [];
  const financedAssetValues: {
    financedAssetId: string;
    balance: number;
    amount: number | null;
  }[] = [];
  for (const r of rows) {
    if (r.mode === "keep") continue;
    let amount: number | null = null;
    if (r.mode === "record") {
      if (!/^\d{1,12}(\.\d{1,2})?$/.test(r.amount))
        throw new Error(
          r.name +
            ": enter a nonnegative amount with at most 12 whole digits and two decimal places.",
        );
      amount = Number(r.amount);
    }
    if (r.kind)
      financedAssetValues.push({
        financedAssetId: r.id,
        balance: r.kind,
        amount,
      });
    else if (r.added) addedItems.push({ trackedItemId: r.id, amount });
    else values.push({ trackedItemId: r.id, amount });
  }
  if (mode === "correct") {
    if (!values.length && !financedAssetValues.length && !addedItems.length)
      throw new Error("Choose at least one value to record or clear.");
    return {
      kind: "correct",
      body: {
        expectedRevision: ctx.sourceRevision,
        ...(addedItems.length ? { addedItems } : {}),
        values,
        financedAssetValues,
      },
    };
  }
  return {
    kind: mode,
    body: {
      snapshotDate:
        ctx.precision === 2 ? ctx.date.slice(0, 7) + "-01" : ctx.date,
      datePrecision: ctx.precision,
      values,
      financedAssetValues,
      ...(mode === "next" ? { sourceSnapshotId: ctx.sourceId || null } : {}),
    },
  };
}
