import { inject, Injectable } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { Observable } from "rxjs";
import { Household } from "../setup/models";

@Injectable({ providedIn: "root" })
export class HouseholdsApi {
  private readonly http = inject(HttpClient);

  list(): Observable<Household[]> {
    return this.http.get<Household[]>("/api/households");
  }
}
