import { Router } from "express";
import { ResolveApprovalSchema } from "@relayflow/shared";
import { approvalService } from "./approval.service.js";

export const approvalRouter = Router();

approvalRouter.get("/pending", async (_req, res, next) => {
  try {
    const approvals = await approvalService.listPendingApprovals();
    res.json({ approvals });
  } catch (err) {
    next(err);
  }
});

approvalRouter.post("/:id/resolve", async (req, res, next) => {
  try {
    const parsed = ResolveApprovalSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Validation failed", details: parsed.error.flatten() });
      return;
    }
    const approval = await approvalService.resolveApproval(req.params.id, parsed.data);
    res.json({ approval });
  } catch (err) {
    next(err);
  }
});
