import { inject, Injectable } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { Observable } from "rxjs";
import { BudgetItem } from "./models";

@Injectable({ providedIn: "root" })
export class BudgetsApi {
  private readonly http = inject(HttpClient);

  getItems(householdId: string, includeRetired = true): Observable<BudgetItem[]> {
    return this.http.get<BudgetItem[]>(
      `/api/households/${householdId}/budgets/items?includeRetired=${includeRetired}`,
    );
  }

  saveItem(
    householdId: string,
    itemId: string | null,
    body: unknown,
  ): Observable<BudgetItem> {
    const url = `/api/households/${householdId}/budgets/items${itemId ? `/${itemId}/details` : ""}`;
    return itemId
      ? this.http.put<BudgetItem>(url, body)
      : this.http.post<BudgetItem>(url, body);
  }

  setItemRetirement(
    householdId: string,
    itemId: string,
    isRetired: boolean,
  ): Observable<BudgetItem> {
    return this.http.put<BudgetItem>(
      `/api/households/${householdId}/budgets/items/${itemId}/retirement`,
      { isRetired },
    );
  }

  getCurrentOutgoingsText(
    householdId: string,
    asOf: string,
    includeRetired = true,
  ): Observable<string> {
    return this.http.get(
      `/api/households/${householdId}/budgets/current-outgoings?asOf=${asOf}&includeRetired=${includeRetired}`,
      { responseType: "text" },
    );
  }

  getPlansText(
    householdId: string,
    pageSize: number,
    before?: string | null,
  ): Observable<string> {
    const query = `?pageSize=${pageSize}${before ? `&before=${before}` : ""}`;
    return this.http.get(
      `/api/households/${householdId}/budgets/snapshots${query}`,
      { responseType: "text" },
    );
  }

  getEffectivePlanText(householdId: string, asOf: string): Observable<string> {
    return this.http.get(
      `/api/households/${householdId}/budgets/snapshots/effective?asOf=${asOf}`,
      { responseType: "text" },
    );
  }

  getCopySourceText(
    householdId: string,
    effectiveFrom: string,
  ): Observable<string> {
    return this.http.get(
      `/api/households/${householdId}/budgets/snapshots/copy-source?effectiveFrom=${effectiveFrom}`,
      { responseType: "text" },
    );
  }

  getPlanText(householdId: string, planId: string): Observable<string> {
    return this.http.get(
      `/api/households/${householdId}/budgets/snapshots/${planId}`,
      { responseType: "text" },
    );
  }

  createPlanText(householdId: string, bodyText: string): Observable<string> {
    return this.http.post(
      `/api/households/${householdId}/budgets/snapshots`,
      bodyText,
      { headers: { "Content-Type": "application/json" }, responseType: "text" },
    );
  }

  correctEntryAmountText(
    householdId: string,
    planId: string,
    entryId: string,
    bodyText: string,
  ): Observable<string> {
    return this.http.put(
      `/api/households/${householdId}/budgets/snapshots/${planId}/entries/${entryId}/amount`,
      bodyText,
      { headers: { "Content-Type": "application/json" }, responseType: "text" },
    );
  }
}
