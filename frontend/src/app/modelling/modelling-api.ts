import { inject, Injectable } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { Observable } from "rxjs";
import { ProjectionInputs, ProjectionPreset, ProjectionRun } from "./models";

@Injectable({ providedIn: "root" })
export class ModellingApi {
  private readonly http = inject(HttpClient);

  listPresets(householdId: string): Observable<ProjectionPreset[]> {
    return this.http.get<ProjectionPreset[]>(`/api/households/${householdId}/projection-presets`);
  }

  savePreset(
    householdId: string,
    presetId: string | null,
    body: Record<string, unknown>,
  ): Observable<ProjectionPreset> {
    const url = `/api/households/${householdId}/projection-presets${presetId ? `/${presetId}` : ""}`;
    return presetId
      ? this.http.put<ProjectionPreset>(url, body)
      : this.http.post<ProjectionPreset>(url, body);
  }

  deletePreset(householdId: string, presetId: string): Observable<void> {
    return this.http.delete<void>(`/api/households/${householdId}/projection-presets/${presetId}`);
  }

  runProjection(
    householdId: string,
    snapshotId: string,
    inputs: ProjectionInputs,
  ): Observable<ProjectionRun> {
    return this.http.post<ProjectionRun>(
      `/api/households/${householdId}/snapshots/${snapshotId}/projection`,
      { inputs },
    );
  }
}
