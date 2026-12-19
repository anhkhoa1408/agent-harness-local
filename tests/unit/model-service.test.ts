import { expect, test } from "vitest";
import { ModelService } from "../../src/application/models";
import { defaultModels } from "../../src/domain/model-policy";

const catalog = {
  listModels: async () => [
    { id: "gpt-6-astra", efforts: ["high"], isDefault: false },
    { id: "gpt-6-luna", efforts: ["medium"], isDefault: true },
  ],
};

test("resolveAttempt rejects a parent model missing from the catalog", async () => {
  const service = new ModelService(catalog);
  await expect(
    service.resolveAttempt("plan", defaultModels(), {
      model: "missing",
      effort: "high",
    }),
  ).rejects.toThrow("parent_model_unavailable");
});
test("resolveAttempt resolves the stage model for an available parent", async () => {
  const service = new ModelService(catalog);
  const choice = await service.resolveAttempt("plan", defaultModels(), {
    model: "gpt-6-astra",
    effort: "high",
  });
  expect(choice.model).toBe("gpt-6-astra");
});
