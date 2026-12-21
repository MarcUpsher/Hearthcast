import { inject, Injectable, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { HouseholdsApi } from "./households-api";
import { message } from "./api-errors";
import { Household } from "../setup/models";

@Injectable({ providedIn: "root" })
export class Workspace {
  private readonly householdsApi = inject(HouseholdsApi);
  households = signal<Household[]>([]);
  current = signal<Household | null>(null);
  error = signal("");
  async load(id?: string) {
    try {
      const rows = await firstValueFrom(this.householdsApi.list());
      this.households.set(rows);
      this.current.set(
        rows.find(
          (h) =>
            h.id ===
            (id ?? this.current()?.id ?? localStorage.getItem("household")),
        ) ??
          rows[0] ??
          null,
      );
      this.error.set("");
    } catch (e) {
      this.error.set(message(e));
    }
  }
  select(id: string) {
    this.current.set(this.households().find((h) => h.id === id) ?? null);
    localStorage.setItem("household", id);
  }
  path(suffix = "") {
    return "households/" + this.current()!.id + (suffix ? "/" + suffix : "");
  }
}
