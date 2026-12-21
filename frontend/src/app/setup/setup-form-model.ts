import { countryOptions, currencyOptions } from "../core/location-options";
import {
  Asset,
  Category,
  Group,
  Household,
  Item,
  Person,
  Share,
} from "./models";

export type SetupKind =
  | "household"
  | "person"
  | "category"
  | "group"
  | "item"
  | "asset";
export type SetupRow = Partial<
  Household & Person & Category & Group & Item & Asset
>;

export interface SetupField {
  key: string;
  label: string;
  type?: string;
  optional?: boolean;
  options?: { id: string; name: string }[];
}

export interface SetupFormSpec {
  kind: SetupKind;
  method: "POST" | "PUT";
  path: string;
  title: string;
  editing: boolean;
  association: boolean;
  financed: boolean;
  fields: SetupField[];
  value: Record<string, unknown>;
}

const textField = (
  key: string,
  label: string,
  optional = false,
  type = "text",
): SetupField => ({ key, label, optional, type });

const selectField = (
  key: string,
  label: string,
  options: { id: string; name: string }[],
): SetupField => ({ key, label, options });

export function buildSetupFormSpec(
  kind: SetupKind,
  row: SetupRow | undefined,
  ctx: {
    householdPath: (suffix: string) => string;
    categories: Category[];
    groups: Group[];
    people: Person[];
    groupName: (id: string) => string;
  },
): SetupFormSpec {
  const editing = !!row;
  const method: "POST" | "PUT" = row ? "PUT" : "POST";
  const value: Record<string, unknown> = {
    name: "",
    institutionName: "",
    fundName: "",
    displayName: "",
    currencyCode: "GBP",
    countryCode: "GB",
    includeInHousehold: false,
    participatesInHouseholdFinances: true,
    hasWithdrawalFacility: false,
    ...row,
  };
  const association = kind === "item" || kind === "asset";
  const financed = kind === "asset";
  let path = "";
  let fields: SetupField[] = [];

  if (kind === "household") {
    path = "households" + (row ? "/" + row.id : "");
    fields = [
      textField("name", "Household name"),
      ...(row
        ? []
        : [textField("firstPersonDisplayName", "First person’s name")]),
    ];
  }
  if (kind === "person") {
    path = ctx.householdPath("people" + (row ? "/" + row.id : ""));
    fields = [
      textField("displayName", "Name"),
      textField(
        "participatesInHouseholdFinances",
        "Participates in household finances",
        false,
        "checkbox",
      ),
    ];
  }
  if (kind === "category") {
    path = ctx.householdPath("categories" + (row ? "/" + row.id : ""));
    fields = [
      textField("name", "Category name"),
      ...(row
        ? []
        : [
            selectField("financialType", "Type", [
              { id: "Asset", name: "Asset" },
              { id: "Debt", name: "Debt" },
            ]),
          ]),
    ];
  }
  if (kind === "group") {
    path = ctx.householdPath(
      "categories/" +
        (row?.categoryId ?? ctx.categories[0]?.id) +
        "/groups" +
        (row ? "/" + row.id : ""),
    );
    fields = [
      ...(row ? [] : [selectField("categoryId", "Category", ctx.categories)]),
      textField("name", "Group name"),
    ];
    value["categoryId"] = row?.categoryId ?? ctx.categories[0]?.id;
  }
  if (association) {
    const segment = kind === "item" ? "tracked-items" : "financed-assets";
    path = ctx.householdPath(segment + (row ? "/" + row.id + "/details" : ""));
    fields = [
      textField("name", "Name"),
      ...(financed
        ? []
        : [
            textField("institutionName", "Institution / platform", true),
            textField("fundName", "Fund name", true),
          ]),
      ...(!row
        ? [
            selectField(
              "groupId",
              "Group",
              ctx.groups
                .filter(
                  (g) =>
                    !financed ||
                    ctx.categories.find((c) => c.id === g.categoryId)
                      ?.financialType === "Asset",
                )
                .map((g) => ({ id: g.id, name: ctx.groupName(g.id) })),
            ),
            ...(financed
              ? []
              : [
                  selectField(
                    "holderPersonId",
                    "Actual account holder",
                    ctx.people.map((p) => ({
                      id: p.id,
                      name: p.displayName,
                    })),
                  ),
                ]),
            selectField("countryCode", "Country", countryOptions),
            selectField("currencyCode", "Currency", currencyOptions),
            ...(financed
              ? [
                  textField(
                    "originalLoanAmount",
                    "Original loan amount",
                    false,
                    "number",
                  ),
                  textField("purchaseDate", "Purchase date", true, "date"),
                  textField("purchasePrice", "Purchase price", true, "number"),
                  textField(
                    "hasWithdrawalFacility",
                    "Withdrawal facility",
                    false,
                    "checkbox",
                  ),
                ]
              : []),
          ]
        : []),
      textField(
        "includeInHousehold",
        "Include in household finances",
        false,
        "checkbox",
      ),
    ];
    for (const p of ctx.people) {
      value["owner_" + p.id] =
        ((row?.owners ?? []).find((s: Share) => s.personId === p.id)
          ?.shareBasisPoints ?? 0) / 100;
      value["household_" + p.id] =
        ((row?.allocations ?? row?.householdAllocations ?? []).find(
          (s: Share) => s.personId === p.id,
        )?.shareBasisPoints ?? 0) / 100;
      value["loan_" + p.id] = row?.loanHolderPersonIds?.includes(p.id) ?? false;
    }
  }

  const title = row
    ? "Edit " + (row.displayName ?? row.name)
    : "Create " +
      ({
        item: "tracked item",
        asset: "financed asset",
        person: "person",
        group: "group",
        category: "category",
        household: "household",
      }[kind] ?? kind);

  return {
    kind,
    method,
    path,
    title,
    editing,
    association,
    financed,
    fields,
    value,
  };
}

export function parseSetupShares(
  prefix: string,
  value: Record<string, unknown>,
  people: Person[],
): Share[] {
  return people
    .map((p) => {
      const n = Number(value[prefix + p.id] ?? 0) * 100;
      if (
        !Number.isFinite(n) ||
        n < 0 ||
        n > 10000 ||
        Math.abs(n - Math.round(n)) > 0.000001
      )
        throw new Error(
          "Shares must be percentages from 0 to 100, with at most two decimal places.",
        );
      return { personId: p.id, shareBasisPoints: Math.round(n) };
    })
    .filter((s) => s.shareBasisPoints > 0);
}

export function buildSetupSaveRequest(
  spec: {
    kind: SetupKind;
    method: "POST" | "PUT";
    path: string;
    fields: SetupField[];
    association: boolean;
    financed: boolean;
  },
  value: Record<string, unknown>,
  people: Person[],
  householdPath: (suffix: string) => string,
): { path: string; body: Record<string, unknown> } {
  for (const f of spec.fields) {
    if (
      !f.optional &&
      (f.type ?? "text") === "text" &&
      !f.options &&
      !String(value[f.key] ?? "").trim()
    )
      throw new Error(f.label + " is required.");
  }
  const body: Record<string, unknown> = {};
  for (const f of spec.fields)
    body[f.key] = value[f.key] === "" && f.optional ? null : value[f.key];
  let path = spec.path;
  if (spec.kind === "group" && spec.method === "POST") {
    path = householdPath("categories/" + value["categoryId"] + "/groups");
    delete body["categoryId"];
  }
  if (spec.association) {
    const allocations = value["includeInHousehold"]
      ? parseSetupShares("household_", value, people)
      : [];
    if (spec.financed) {
      body["owners"] = parseSetupShares("owner_", value, people);
      body["loanHolderPersonIds"] = people
        .filter((p) => value["loan_" + p.id])
        .map((p) => p.id);
      body["householdAllocations"] = allocations;
    } else body["allocations"] = allocations;
  }
  return { path, body };
}
