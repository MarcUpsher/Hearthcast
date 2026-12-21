import { inject, Injectable } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { Observable } from "rxjs";
import { SnapshotActivity } from "../snapshots/models";
import { Asset, Category, Group, Item } from "./models";

@Injectable({ providedIn: "root" })
export class SetupApi {
  private readonly http = inject(HttpClient);

  getCategories(householdId: string): Observable<Category[]> {
    return this.http.get<Category[]>(`/api/households/${householdId}/categories`);
  }

  getGroups(householdId: string, categoryId: string): Observable<Group[]> {
    return this.http.get<Group[]>(`/api/households/${householdId}/categories/${categoryId}/groups`);
  }

  getTrackedItems(householdId: string): Observable<Item[]> {
    return this.http.get<Item[]>(`/api/households/${householdId}/tracked-items`);
  }

  getFinancedAssets(householdId: string): Observable<Asset[]> {
    return this.http.get<Asset[]>(`/api/households/${householdId}/financed-assets`);
  }

  getSnapshotActivity(householdId: string): Observable<SnapshotActivity> {
    return this.http.get<SnapshotActivity>(`/api/households/${householdId}/snapshots/activity`);
  }

  save(method: "POST" | "PUT", path: string, body: Record<string, unknown>): Observable<{ id: string }> {
    return this.http.request<{ id: string }>(method, "/api/" + path, { body });
  }

  setRetirement(
    householdId: string,
    kind: "tracked-items" | "financed-assets",
    id: string,
    isRetired: boolean,
  ): Observable<void> {
    return this.http.put<void>(`/api/households/${householdId}/${kind}/${id}/retirement`, { isRetired });
  }

  removePerson(householdId: string, personId: string): Observable<void> {
    return this.http.delete<void>(`/api/households/${householdId}/people/${personId}`);
  }
}
