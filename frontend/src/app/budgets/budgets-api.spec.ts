import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { firstValueFrom } from "rxjs";
import { expect, it } from "vitest";
import { BudgetsApi } from "./budgets-api";

it("transports prepared JSON with exact decimal tokens and retains the raw response", async () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const body = '{"plannedAmount":999999999999.123456}';
  const pending = firstValueFrom(
    TestBed.inject(BudgetsApi).correctEntryAmountText("test", "plan", "entry", body),
  );
  const http = TestBed.inject(HttpTestingController);
  const request = http.expectOne("/api/households/test/budgets/snapshots/plan/entries/entry/amount");
  expect(request.request.method).toBe("PUT");
  expect(request.request.headers.get("Content-Type")).toBe("application/json");
  expect(request.request.serializeBody()).toBe(body);
  expect(request.request.responseType).toBe("text");
  request.flush(body);
  expect(await pending).toBe(body);
  http.verify();
});
