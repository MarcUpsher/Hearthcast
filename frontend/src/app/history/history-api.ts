import { inject, Injectable } from "@angular/core";
import { HttpClient, HttpParams } from "@angular/common/http";
import { Observable } from "rxjs";
import { HistorySeries } from "./models";

export interface HistorySeriesParams {
  from: string;
  to: string;
  intervalMonths: number;
  currency: string;
}

@Injectable({ providedIn: "root" })
export class HistoryApi {
  private readonly http = inject(HttpClient);

  getSeries(householdId: string, params: HistorySeriesParams): Observable<HistorySeries> {
    const httpParams = new HttpParams({
      fromObject: {
        from: params.from,
        to: params.to,
        intervalMonths: String(params.intervalMonths),
        currency: params.currency,
      },
    });
    return this.http.get<HistorySeries>(`/api/households/${householdId}/summary-history`, {
      params: httpParams,
    });
  }
}
