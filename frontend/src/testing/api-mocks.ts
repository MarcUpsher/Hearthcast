import { defer, from, of } from "rxjs";
import { BudgetsApi } from "../app/budgets/budgets-api";
import { SpendingApi } from "../app/spending/spending-api";

type AnyFn = (...args: never[]) => unknown;
type GetFn = (path: string) => Promise<unknown>;
type SendFn = (method: string, path: string, body: unknown) => Promise<unknown>;
type GetTextFn = (path: string) => Promise<string>;
type SendTextFn = (method: string, path: string, body: string) => Promise<string>;

const noop = () => Promise.resolve(undefined as never);
const toObservable = (value: unknown) =>
  value instanceof Promise ? from(value) : of(value);

export function mockBudgetsApi(fns: {
  get?: AnyFn | object;
  send?: AnyFn | object;
  getText?: AnyFn | object;
  sendText?: AnyFn | object;
}) {
  const get = (fns.get ?? noop) as GetFn;
  const send = (fns.send ?? noop) as SendFn;
  const getText = (fns.getText ?? (async (p: string) => JSON.stringify(await get(p)))) as GetTextFn;
  const sendText = (fns.sendText ?? (async (m: string, p: string, b: string) => JSON.stringify(await send(m, p, b)))) as SendTextFn;

  return {
    provide: BudgetsApi,
    useValue: {
      getItems: (h: string, includeRetired = true) =>
        defer(() => toObservable(get(`households/${h}/budgets/items?includeRetired=${includeRetired}`))),
      saveItem: (h: string, id: string | null, body: unknown) =>
        defer(() => toObservable(send(id ? "PUT" : "POST", `households/${h}/budgets/items${id ? `/${id}/details` : ""}`, body))),
      setItemRetirement: (h: string, id: string, isRetired: boolean) =>
        defer(() => toObservable(send("PUT", `households/${h}/budgets/items/${id}/retirement`, { isRetired }))),
      getCurrentOutgoingsText: (h: string, asOf: string, includeRetired = true) =>
        defer(() => toObservable(getText(`households/${h}/budgets/current-outgoings?asOf=${asOf}&includeRetired=${includeRetired}`))),
      getPlansText: (h: string, pageSize: number, before?: string | null) =>
        defer(() => toObservable(getText(`households/${h}/budgets/snapshots?pageSize=${pageSize}${before ? `&before=${before}` : ""}`))),
      getEffectivePlanText: (h: string, asOf: string) =>
        defer(() => toObservable(getText(`households/${h}/budgets/snapshots/effective?asOf=${asOf}`))),
      getCopySourceText: (h: string, effectiveFrom: string) =>
        defer(() => toObservable(getText(`households/${h}/budgets/snapshots/copy-source?effectiveFrom=${effectiveFrom}`))),
      getPlanText: (h: string, planId: string) =>
        defer(() => toObservable(getText(`households/${h}/budgets/snapshots/${planId}`))),
      createPlanText: (h: string, bodyText: string) =>
        defer(() => toObservable(sendText("POST", `households/${h}/budgets/snapshots`, bodyText))),
      correctEntryAmountText: (h: string, planId: string, entryId: string, bodyText: string) =>
        defer(() => toObservable(sendText("PUT", `households/${h}/budgets/snapshots/${planId}/entries/${entryId}/amount`, bodyText))),
    },
  };
}

export function mockSpendingApi(fns: {
  get?: AnyFn | object;
  send?: AnyFn | object;
  getText?: AnyFn | object;
}) {
  const get = (fns.get ?? noop) as GetFn;
  const send = (fns.send ?? noop) as SendFn;
  const getText = (fns.getText ?? (async (p: string) => JSON.stringify(await get(p)))) as GetTextFn;

  return {
    provide: SpendingApi,
    useValue: {
      getCategories: (h: string, includeRetired = true) =>
        defer(() => toObservable(get(`households/${h}/spending/categories?includeRetired=${includeRetired}`))),
      getMerchants: (h: string, includeRetired = true) =>
        defer(() => toObservable(get(`households/${h}/spending/merchants?includeRetired=${includeRetired}`))),
      getSetupEntries: (h: string, kind: string, includeRetired = true) =>
        defer(() => toObservable(get(`households/${h}/spending/${kind}?includeRetired=${includeRetired}`))),
      saveSetupEntry: (h: string, kind: string, method: string, suffix: string, body: unknown) =>
        defer(() => toObservable(send(method, `households/${h}/spending/${kind}${suffix}`, body))),
      getCurrencies: (h: string) =>
        defer(() => toObservable(get(`households/${h}/spending/currencies`))),
      getItems: (h: string, includeRetired = true) =>
        defer(() => toObservable(get(`households/${h}/spending/items?includeRetired=${includeRetired}`))),
      createItem: (h: string, body: unknown) =>
        defer(() => toObservable(send("POST", `households/${h}/spending/items`, body))),
      saveItem: (h: string, id: string | null, body: unknown) =>
        defer(() => toObservable(send(id ? "PUT" : "POST", `households/${h}/spending/items${id ? `/${id}/details` : ""}`, body))),
      setItemRetirement: (h: string, id: string, isRetired: boolean) =>
        defer(() => toObservable(send("PUT", `households/${h}/spending/items/${id}/retirement`, { isRetired }))),
      getItemUsualPrices: (h: string, itemId: string) =>
        defer(() => toObservable(get(`households/${h}/spending/items/${itemId}/usual-prices`))),
      saveUsualPrice: (h: string, id: string | null, body: unknown) =>
        defer(() => toObservable(send(id ? "PUT" : "POST", `households/${h}/spending/usual-prices${id ? `/${id}` : ""}`, body))),
      getUsualPrice: (h: string, priceId: string) =>
        defer(() => toObservable(get(`households/${h}/spending/usual-prices/${priceId}`))),
      lookupUsualPrice: (h: string, itemId: string, query: URLSearchParams) =>
        defer(() => toObservable(get(`households/${h}/spending/items/${itemId}/usual-price?${query}`))),
      lookupLastPaidPrice: (h: string, itemId: string, query: URLSearchParams) =>
        defer(() => toObservable(get(`households/${h}/spending/items/${itemId}/last-paid-price?${query}`))),
      listRecords: (h: string, query: URLSearchParams) =>
        defer(() => toObservable(get(`households/${h}/spending/records?${query}`))),
      getRecord: (h: string, recordId: string) =>
        defer(() => toObservable(get(`households/${h}/spending/records/${recordId}`))),
      createRecord: (h: string, body: unknown) =>
        defer(() => toObservable(send("POST", `households/${h}/spending/records`, body))),
      updateRecord: (h: string, recordId: string, suffix: string, body: unknown) =>
        defer(() => toObservable(send("PUT", `households/${h}/spending/records/${recordId}${suffix}`, body))),
      voidRecord: (h: string, recordId: string, expectedRevision: string) =>
        defer(() => toObservable(send("POST", `households/${h}/spending/records/${recordId}/void`, { expectedRevision }))),
      getSummaryText: (h: string, query: URLSearchParams) =>
        defer(() => toObservable(getText(`households/${h}/spending/summary?${query}`))),
    },
  };
}
