import { inject, Injectable } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { Observable } from "rxjs";
import {
  SpendingCurrency,
  SpendingHistoryPage,
  SpendingItem,
  SpendingLastPrice,
  SpendingRecord,
  SpendingSetupEntry,
  SpendingUsualPrice,
} from "./models";

@Injectable({ providedIn: "root" })
export class SpendingApi {
  private readonly http = inject(HttpClient);

  getCategories(
    householdId: string,
    includeRetired = true,
  ): Observable<SpendingSetupEntry[]> {
    return this.getSetupEntries(householdId, "categories", includeRetired);
  }

  getMerchants(
    householdId: string,
    includeRetired = true,
  ): Observable<SpendingSetupEntry[]> {
    return this.getSetupEntries(householdId, "merchants", includeRetired);
  }

  getSetupEntries(
    householdId: string,
    kind: "categories" | "merchants",
    includeRetired = true,
  ): Observable<SpendingSetupEntry[]> {
    return this.http.get<SpendingSetupEntry[]>(
      `/api/households/${householdId}/spending/${kind}?includeRetired=${includeRetired}`,
    );
  }

  saveSetupEntry(
    householdId: string,
    kind: "categories" | "merchants",
    method: "POST" | "PUT",
    suffix: string,
    body: unknown,
  ): Observable<SpendingSetupEntry> {
    return this.http.request<SpendingSetupEntry>(
      method,
      `/api/households/${householdId}/spending/${kind}${suffix}`,
      { body },
    );
  }

  getCurrencies(householdId: string): Observable<SpendingCurrency[]> {
    return this.http.get<SpendingCurrency[]>(
      `/api/households/${householdId}/spending/currencies`,
    );
  }

  getItems(
    householdId: string,
    includeRetired = true,
  ): Observable<SpendingItem[]> {
    return this.http.get<SpendingItem[]>(
      `/api/households/${householdId}/spending/items?includeRetired=${includeRetired}`,
    );
  }

  createItem(householdId: string, body: unknown): Observable<SpendingItem> {
    return this.http.post<SpendingItem>(
      `/api/households/${householdId}/spending/items`,
      body,
    );
  }

  saveItem(
    householdId: string,
    itemId: string | null,
    body: unknown,
  ): Observable<SpendingItem> {
    const url = `/api/households/${householdId}/spending/items${itemId ? `/${itemId}/details` : ""}`;
    return itemId
      ? this.http.put<SpendingItem>(url, body)
      : this.http.post<SpendingItem>(url, body);
  }

  setItemRetirement(
    householdId: string,
    itemId: string,
    isRetired: boolean,
  ): Observable<SpendingItem> {
    return this.http.put<SpendingItem>(
      `/api/households/${householdId}/spending/items/${itemId}/retirement`,
      { isRetired },
    );
  }

  getItemUsualPrices(
    householdId: string,
    itemId: string,
  ): Observable<SpendingUsualPrice[]> {
    return this.http.get<SpendingUsualPrice[]>(
      `/api/households/${householdId}/spending/items/${itemId}/usual-prices`,
    );
  }

  saveUsualPrice(
    householdId: string,
    priceId: string | null,
    body: unknown,
  ): Observable<SpendingUsualPrice> {
    const url = `/api/households/${householdId}/spending/usual-prices${priceId ? `/${priceId}` : ""}`;
    return priceId
      ? this.http.put<SpendingUsualPrice>(url, body)
      : this.http.post<SpendingUsualPrice>(url, body);
  }

  getUsualPrice(
    householdId: string,
    priceId: string,
  ): Observable<SpendingUsualPrice> {
    return this.http.get<SpendingUsualPrice>(
      `/api/households/${householdId}/spending/usual-prices/${priceId}`,
    );
  }

  lookupUsualPrice(
    householdId: string,
    itemId: string,
    query: URLSearchParams,
  ): Observable<SpendingUsualPrice | null> {
    return this.http.get<SpendingUsualPrice | null>(
      `/api/households/${householdId}/spending/items/${itemId}/usual-price?${query}`,
    );
  }

  lookupLastPaidPrice(
    householdId: string,
    itemId: string,
    query: URLSearchParams,
  ): Observable<SpendingLastPrice | null> {
    return this.http.get<SpendingLastPrice | null>(
      `/api/households/${householdId}/spending/items/${itemId}/last-paid-price?${query}`,
    );
  }

  listRecords(
    householdId: string,
    query: URLSearchParams,
  ): Observable<SpendingHistoryPage> {
    return this.http.get<SpendingHistoryPage>(
      `/api/households/${householdId}/spending/records?${query}`,
    );
  }

  getRecord(householdId: string, recordId: string): Observable<SpendingRecord> {
    return this.http.get<SpendingRecord>(
      `/api/households/${householdId}/spending/records/${recordId}`,
    );
  }

  createRecord(householdId: string, body: unknown): Observable<SpendingRecord> {
    return this.http.post<SpendingRecord>(
      `/api/households/${householdId}/spending/records`,
      body,
    );
  }

  updateRecord(
    householdId: string,
    recordId: string,
    suffix: string,
    body: unknown,
  ): Observable<SpendingRecord> {
    return this.http.put<SpendingRecord>(
      `/api/households/${householdId}/spending/records/${recordId}${suffix}`,
      body,
    );
  }

  voidRecord(
    householdId: string,
    recordId: string,
    expectedRevision: string,
  ): Observable<SpendingRecord> {
    return this.http.post<SpendingRecord>(
      `/api/households/${householdId}/spending/records/${recordId}/void`,
      { expectedRevision },
    );
  }

  getSummaryText(
    householdId: string,
    query: URLSearchParams,
  ): Observable<string> {
    return this.http.get(
      `/api/households/${householdId}/spending/summary?${query}`,
      { responseType: "text" },
    );
  }
}
