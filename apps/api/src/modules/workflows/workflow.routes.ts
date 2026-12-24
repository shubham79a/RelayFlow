import { Router } from "express";
import { CreateWorkflowRunSchema } from "@relayflow/shared";
import { workflowService } from "./workflow.service.js";

export const workflowRouter = Router();

workflowRouter.get("/", async (_req, res, next) => {
  try {
    const runs = await workflowService.listRuns();
    res.json({ runs });
  } catch (err) {
    next(err);
  }
});

workflowRouter.get("/:id", async (req, res, next) => {
  try {
    const run = await workflowService.getRunById(req.params.id);
    if (!run) {
      res.status(404).json({ error: "Workflow run not found" });
      return;
    }
    res.json({ run });
  } catch (err) {
    next(err);
  }
});

workflowRouter.post("/", async (req, res, next) => {
  try {
    const parsed = CreateWorkflowRunSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Validation failed", details: parsed.error.flatten() });
      return;
    }
    const run = await workflowService.createRun(parsed.data);
    res.status(201).json({ run });
  } catch (err) {
    next(err);
  }
});

workflowRouter.post("/:id/cancel", async (req, res, next) => {
  try {
    const run = await workflowService.cancelRun(req.params.id);
    res.json({ run });
  } catch (err) {
    next(err);
  }
});
