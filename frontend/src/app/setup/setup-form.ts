import { Component, input, output } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatCheckboxModule } from "@angular/material/checkbox";
import { MatInputModule } from "@angular/material/input";
import { MatSelectModule } from "@angular/material/select";
import { MoneyInput, currencySymbol } from "../core/money";
import { Person } from "./models";
import { SetupField } from "./setup-form-model";

@Component({
  selector: "app-setup-form",
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatInputModule,
    MatSelectModule,
    MoneyInput,
  ],
  templateUrl: "setup-form.html",
})
export class SetupForm {
  readonly fields = input.required<SetupField[]>();
  readonly value = input.required<Record<string, unknown>>();
  readonly editing = input(false);
  readonly association = input(false);
  readonly financed = input(false);
  readonly busy = input(false);
  readonly formError = input("");
  readonly people = input<Person[]>([]);
  readonly currencyCode = input("GBP");

  readonly submitted = output<void>();
  readonly cancelled = output<void>();
  readonly fieldSelectionChange = output<{ key: string; value: string }>();

  readonly currencySymbol = currencySymbol;
}
