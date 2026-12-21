import { Snapshot } from "../snapshots/models";
import {
  Assumptions,
  CurrencyPot,
  LoanSettings,
  ProjectionInputs,
} from "./models";

export interface GroupOption {
  id: string;
  name: string;
  category: string;
  missing?: boolean;
}

export interface AssetOption {
  id: string;
  name: string;
  currency: string;
  value: number | null;
  debt: number | null;
  missing?: boolean;
}

export function defaultAssumptions(): Assumptions {
  return {
    currencyCode: "",
    durationYears: 10,
    currencies: [],
    annualInflationPercent: 3,
    showInflationAdjustedValues: false,
    expenseTarget: null,
  };
}

export function newCurrencyPot(currencyCode: string): CurrencyPot {
  return {
    currencyCode,
    monthlyInvestmentContribution: 0,
    annualInvestmentReturnPercent: 5,
    monthlySavingsContribution: 0,
    annualSavingsInterestPercent: 2,
  };
}

export function newLoanSettings(financedAssetId: string): LoanSettings {
  return {
    financedAssetId,
    monthlyLoanPaymentInAssetCurrency: 0,
    extraMonthlyLoanPaymentInAssetCurrency: 0,
    investmentCurrencyAfterPayoff: "",
    annualLoanInterestPercent: 0,
    annualAssetAppreciationPercent: 0,
  };
}

export function collectSnapshotCurrencies(
  snapshot: Snapshot | null,
  currentCurrencyCode: string,
): string[] {
  return [
    ...new Set([
      ...(snapshot?.itemSnapshots.map((i) => i.currencyCode) ?? []),
      ...(snapshot?.financedAssetSnapshots.map((a) => a.currencyCode) ?? []),
      ...(snapshot?.exchangeRates?.flatMap((r) => [
        r.baseCurrency,
        r.quoteCurrency,
      ]) ?? []),
      ...(currentCurrencyCode ? [currentCurrencyCode] : []),
    ]),
  ].sort();
}

export function buildGroupOptions(
  snapshot: Snapshot | null,
  selectedGroupIds: string[],
  groupNames: Map<string, GroupOption>,
): { category: string; options: GroupOption[] }[] {
  const options = new Map<string, GroupOption>();
  for (const item of snapshot?.itemSnapshots ?? [])
    if (item.includeInHousehold && item.financialType === 1)
      options.set(item.groupId, {
        id: item.groupId,
        name: item.groupName,
        category: item.categoryName,
      });
  for (const id of selectedGroupIds)
    if (!options.has(id))
      options.set(id, {
        ...(groupNames.get(id) ?? {
          id,
          name: id,
          category: "Missing selections",
        }),
        missing: true,
      });
  const rows = [...options.values()].sort(
    (a, b) =>
      a.category.localeCompare(b.category) || a.name.localeCompare(b.name),
  );
  return [...new Set(rows.map((r) => r.category))].map((category) => ({
    category,
    options: rows.filter((r) => r.category === category),
  }));
}

export function buildAssetOptions(
  snapshot: Snapshot | null,
  selectedAssetIds: string[],
  assetNames: Map<string, AssetOption>,
): AssetOption[] {
  const options = new Map<string, AssetOption>();
  for (const asset of snapshot?.financedAssetSnapshots ?? [])
    if (asset.includeInHousehold)
      options.set(asset.financedAssetId, {
        id: asset.financedAssetId,
        name: asset.assetName,
        currency: asset.currencyCode,
        value: asset.currentValuation,
        debt: asset.outstandingLoanBalance,
      });
  for (const id of selectedAssetIds)
    if (!options.has(id))
      options.set(id, {
        ...(assetNames.get(id) ?? {
          id,
          name: id,
          currency: "",
          value: null,
          debt: null,
        }),
        missing: true,
      });
  return [...options.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function buildProjectionInputs(
  assumptions: Assumptions,
  adjusted: boolean,
  investmentGroups: string[],
  savingsGroups: string[],
  selectedAssets: string[],
  loans: Record<string, LoanSettings>,
): ProjectionInputs {
  return {
    assumptions: {
      ...assumptions,
      currencies: assumptions.currencies.map((c) => ({ ...c })),
      showInflationAdjustedValues: adjusted,
      expenseTarget: assumptions.expenseTarget
        ? { ...assumptions.expenseTarget }
        : null,
    },
    groups: [
      ...investmentGroups.map((groupId) => ({
        groupId,
        bucket: "Investment" as const,
      })),
      ...savingsGroups.map((groupId) => ({
        groupId,
        bucket: "Savings" as const,
      })),
    ],
    financedAssets: selectedAssets.map((id) => ({ ...loans[id] })),
  };
}

export function buildPresetDraftKey(
  presetName: string,
  presetDefault: boolean,
  inputs: ProjectionInputs,
): string {
  // Ordering selections has no effect on a scenario's meaning.
  inputs.groups.sort((a, b) => a.groupId.localeCompare(b.groupId));
  inputs.financedAssets.sort((a, b) =>
    a.financedAssetId.localeCompare(b.financedAssetId),
  );
  inputs.assumptions.currencies.sort((a, b) =>
    a.currencyCode.localeCompare(b.currencyCode),
  );
  return JSON.stringify({
    name: presetName.trim(),
    isDefault: presetDefault,
    inputs,
  });
}

export function reconcileGroupCurrencyPots(
  snapshot: Snapshot | null,
  selectedGroupIds: string[],
  pots: CurrencyPot[],
): void {
  const existing = new Set(pots.map((c) => c.currencyCode));
  for (const item of snapshot?.itemSnapshots ?? []) {
    if (
      selectedGroupIds.includes(item.groupId) &&
      item.includeInHousehold &&
      item.financialType === 1 &&
      !existing.has(item.currencyCode)
    ) {
      pots.push(newCurrencyPot(item.currencyCode));
      existing.add(item.currencyCode);
    }
  }
}

export function validateProjectionScenario(
  assumptions: Assumptions,
  investmentGroups: string[],
  savingsGroups: string[],
  selectedAssets: string[],
  loans: Record<string, LoanSettings>,
  potCodes: string[],
): string {
  const rate = (v: number | null, negative = true) =>
    v !== null &&
    Number.isFinite(v) &&
    v <= 100 &&
    (negative ? v > -100 : v >= 0);
  const amount = (v: number | null) =>
    v !== null && Number.isFinite(v) && v >= 0;
  if (
    !Number.isInteger(assumptions.durationYears) ||
    assumptions.durationYears! < 1 ||
    assumptions.durationYears! > 100
  )
    return "Enter a whole duration from 1 to 100 years.";
  if (!assumptions.currencies.length) return "Add at least one currency pot.";
  for (const pot of assumptions.currencies) {
    if (
      !amount(pot.monthlyInvestmentContribution) ||
      !amount(pot.monthlySavingsContribution)
    )
      return "Monthly contributions must be zero or a positive amount.";
    if (
      !rate(pot.annualInvestmentReturnPercent) ||
      !rate(pot.annualSavingsInterestPercent)
    )
      return "Annual returns must be greater than −100% and at most 100%.";
  }
  if (!rate(assumptions.annualInflationPercent))
    return "Inflation must be greater than −100% and at most 100%.";
  if (!assumptions.currencyCode) return "Select a projection currency.";
  if (assumptions.expenseTarget) {
    const target = assumptions.expenseTarget;
    if (!amount(target.annualExpenses) || target.annualExpenses! <= 0)
      return "Enter annual expenses greater than zero.";
    if (!target.currencyCode) return "Select an expense currency.";
    if (
      !rate(target.annualWithdrawalRatePercent, false) ||
      target.annualWithdrawalRatePercent! <= 0
    )
      return "The withdrawal rate must be greater than zero and at most 100%.";
  }
  if (investmentGroups.some((id) => savingsGroups.includes(id)))
    return "A group can only be included in one bucket.";
  for (const id of selectedAssets) {
    const loan = loans[id];
    if (
      !loan ||
      !amount(loan.monthlyLoanPaymentInAssetCurrency) ||
      !amount(loan.extraMonthlyLoanPaymentInAssetCurrency) ||
      !potCodes.includes(loan.investmentCurrencyAfterPayoff) ||
      !rate(loan.annualLoanInterestPercent, false) ||
      !rate(loan.annualAssetAppreciationPercent)
    )
      return "Check each loan's payment, interest (0–100%) and asset growth (greater than −100% to 100%).";
  }
  return "";
}
