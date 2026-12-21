import { inject, Injectable } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { Observable } from "rxjs";
import { MergedReport, Report } from "../summaries/models";
import { Inventory, Snapshot } from "./models";

@Injectable({ providedIn: "root" })
export class SnapshotsApi {
  private readonly http = inject(HttpClient);

  list(householdId: string): Observable<Inventory[]> {
    return this.http.get<Inventory[]>(`/api/households/${householdId}/snapshots`);
  }

  get(householdId: string, snapshotId: string): Observable<Snapshot> {
    return this.http.get<Snapshot>(`/api/households/${householdId}/snapshots/${snapshotId}`);
  }

  getHouseholdSummary(householdId: string, snapshotId: string): Observable<Report> {
    return this.http.get<Report>(`/api/households/${householdId}/snapshots/${snapshotId}/household-summary`);
  }

  getIndividualHoldings(householdId: string, snapshotId: string): Observable<Report> {
    return this.http.get<Report>(`/api/households/${householdId}/snapshots/${snapshotId}/individual-holdings`);
  }

  getSummary(householdId: string, snapshotId: string): Observable<Report> {
    return this.http.get<Report>(`/api/households/${householdId}/snapshots/${snapshotId}/summary`);
  }

  getMergedSummary(householdId: string, snapshotId: string): Observable<MergedReport> {
    return this.http.get<MergedReport>(`/api/households/${householdId}/snapshots/${snapshotId}/merged-summary`);
  }

  retryExchangeRates(householdId: string, snapshotId: string, expectedRevision: string): Observable<void> {
    return this.http.post<void>(
      `/api/households/${householdId}/snapshots/${snapshotId}/exchange-rates/retry`,
      { expectedRevision },
    );
  }

  create(householdId: string, body: Record<string, unknown>): Observable<Snapshot> {
    return this.http.post<Snapshot>(`/api/households/${householdId}/snapshots`, body);
  }

  createNext(householdId: string, body: Record<string, unknown>): Observable<Snapshot> {
    return this.http.post<Snapshot>(`/api/households/${householdId}/snapshots/next`, body);
  }

  correctValues(householdId: string, snapshotId: string, body: Record<string, unknown>): Observable<Snapshot> {
    return this.http.patch<Snapshot>(`/api/households/${householdId}/snapshots/${snapshotId}/values`, body);
  }
}
