import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import {
  Sparkles,
  Save,
  Eye,
  Upload,
  RotateCcw,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  AlertTriangle,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import { AdminErrorBanner } from "@/components/admin/AdminListStatus";
import { Switch } from "@/components/ui/switch";
import { logAdminActivity } from "@/lib/adminActivityLog";
import {
  DEFAULT_QUIZ_CONFIG,
  validateQuizConfig,
  type QuizConfig,
  type QuizOptionRule,
  type QuizStepConfig,
  type QuizVersionRecord,
} from "@/lib/quiz";

const AdminQuiz = () => {
  const [versions, setVersions] = useState<QuizVersionRecord[]>([]);
  const [activeConcerns, setActiveConcerns] = useState<string[]>([]);
  const [draftConfig, setDraftConfig] = useState<QuizConfig>(DEFAULT_QUIZ_CONFIG);
  const [draftVersionId, setDraftVersionId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const { toast } = useToast();

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const [{ data: verData, error: vErr }, { data: hcData }] = await Promise.all([
      (supabase.from("quiz_versions" as any) as any)
        .select("*")
        .order("version_number", { ascending: false }),
      supabase.from("health_concerns").select("slug").eq("is_active", true),
    ]);

    if (vErr) {
      setErrorMsg(vErr.message);
      setLoading(false);
      return;
    }

    const list = (verData || []) as QuizVersionRecord[];
    setVersions(list);
    setActiveConcerns((hcData || []).map((h: any) => h.slug));

    const existingDraft = list.find((v) => v.status === "draft");
    const published = list.find((v) => v.status === "published");
    const base = existingDraft || published;
    if (base) {
      setDraftVersionId(existingDraft ? existingDraft.id : null);
      setDraftConfig(JSON.parse(JSON.stringify(base.config || DEFAULT_QUIZ_CONFIG)));
      setNotes(existingDraft?.notes || "");
    } else {
      setDraftVersionId(null);
      setDraftConfig(JSON.parse(JSON.stringify(DEFAULT_QUIZ_CONFIG)));
      setNotes("");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const validation = validateQuizConfig(draftConfig, activeConcerns);

  const saveDraft = async (): Promise<QuizVersionRecord | null> => {
    setSaving(true);
    const nextVersionNumber =
      versions.length > 0 ? Math.max(...versions.map((v) => v.version_number)) + 1 : 1;

    const payload = {
      title: draftConfig.heroTitle.trim() || "Wellness Quiz",
      subtitle: draftConfig.heroSubtitle.trim(),
      config: draftConfig,
      notes: notes.trim() || null,
      status: "draft",
      updated_at: new Date().toISOString(),
    };

    const res = draftVersionId
      ? await (supabase.from("quiz_versions" as any) as any)
          .update(payload)
          .eq("id", draftVersionId)
          .select()
          .single()
      : await (supabase.from("quiz_versions" as any) as any)
          .insert({ ...payload, version_number: nextVersionNumber })
          .select()
          .single();

    setSaving(false);
    if (res.error) {
      toast({ title: "Failed to save draft", description: res.error.message, variant: "destructive" });
      return null;
    }
    setDraftVersionId(res.data.id);
    await logAdminActivity({
      action: draftVersionId ? "update" : "create",
      entityType: "quiz_version",
      entityId: res.data.id,
      summary: `Saved Wellness Quiz draft v${res.data.version_number}`,
      after: { version_number: res.data.version_number, steps: draftConfig.steps.length },
    });
    toast({ title: "Quiz Draft Saved", description: "You can preview the draft before publishing." });
    await loadAll();
    return res.data as QuizVersionRecord;
  };

  const publishDraft = async () => {
    if (!validation.valid) {
      toast({
        title: "Validation failed",
        description: validation.errors[0] || "Fix validation errors before publishing.",
        variant: "destructive",
      });
      return;
    }

    setPublishing(true);
    const saved = await saveDraft();
    if (!saved) {
      setPublishing(false);
      return;
    }

    const { error } = await (supabase.rpc as any)("publish_quiz_version", {
      p_version_id: saved.id,
    });

    setPublishing(false);
    if (error) {
      toast({ title: "Publish failed", description: error.message, variant: "destructive" });
      return;
    }

    await logAdminActivity({
      action: "publish",
      entityType: "quiz_version",
      entityId: saved.id,
      summary: `Published Wellness Quiz v${saved.version_number}`,
      after: { version_number: saved.version_number, status: "published" },
    });
    toast({ title: "Quiz Published Live!", description: `Version v${saved.version_number} is now live.` });
    await loadAll();
  };

  const rollbackToVersion = async (ver: QuizVersionRecord) => {
    const check = validateQuizConfig(ver.config, activeConcerns);
    if (!check.valid) {
      toast({
        title: "Cannot roll back directly",
        description: check.errors[0] || "Target version fails current catalog validation.",
        variant: "destructive",
      });
      return;
    }

    setPublishing(true);
    const { error } = await (supabase.rpc as any)("rollback_quiz_version", {
      p_version_id: ver.id,
      p_discard_draft: false,
    });

    setPublishing(false);
    if (error) {
      toast({ title: "Rollback failed", description: error.message, variant: "destructive" });
      return;
    }

    await logAdminActivity({
      action: "rollback",
      entityType: "quiz_version",
      entityId: ver.id,
      summary: `Rolled back Wellness Quiz to v${ver.version_number}`,
      after: { version_number: ver.version_number, status: "published" },
    });
    toast({ title: `Rolled back to v${ver.version_number}` });
    await loadAll();
  };

  const updateStep = (stepIdx: number, patch: Partial<QuizStepConfig>) => {
    setDraftConfig((prev) => {
      const nextSteps = [...prev.steps];
      nextSteps[stepIdx] = { ...nextSteps[stepIdx], ...patch };
      return { ...prev, steps: nextSteps };
    });
  };

  const moveStep = (stepIdx: number, dir: -1 | 1) => {
    const target = stepIdx + dir;
    if (target < 0 || target >= draftConfig.steps.length) return;
    setDraftConfig((prev) => {
      const next = [...prev.steps];
      const [moved] = next.splice(stepIdx, 1);
      next.splice(target, 0, moved);
      return { ...prev, steps: next };
    });
  };

  const updateOption = (stepIdx: number, optIdx: number, patch: Partial<QuizOptionRule>) => {
    setDraftConfig((prev) => {
      const nextSteps = [...prev.steps];
      const opts = [...(nextSteps[stepIdx].options || [])];
      opts[optIdx] = { ...opts[optIdx], ...patch };
      nextSteps[stepIdx] = { ...nextSteps[stepIdx], options: opts };
      return { ...prev, steps: nextSteps };
    });
  };

  const addOption = (stepIdx: number) => {
    updateStep(stepIdx, {
      options: [
        ...(draftConfig.steps[stepIdx].options || []),
        {
          id: `opt-${Date.now()}`,
          label: "New Option",
          desc: "",
          weight: 1,
          targetConcerns: [],
          keywords: [],
          reason: "",
        },
      ],
    });
  };

  const removeOption = (stepIdx: number, optIdx: number) => {
    const opts = [...(draftConfig.steps[stepIdx].options || [])];
    opts.splice(optIdx, 1);
    updateStep(stepIdx, { options: opts });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading Quiz CMS...
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-16">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-6 w-6 text-primary" />
            <h2 className="text-2xl font-heading font-bold text-foreground">Wellness Quiz CMS</h2>
            {draftVersionId && <Badge variant="secondary">Unsaved / Draft Active</Badge>}
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Edit quiz copy, step order, answer choices, and recommendation weights. Validate and preview before publishing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={saveDraft} disabled={saving}>
            <Save className="h-3.5 w-3.5 mr-1.5" /> {saving ? "Saving..." : "Save Draft"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              const saved = await saveDraft();
              if (saved) window.open("/quiz?preview=draft", "_blank", "noopener");
            }}
          >
            <Eye className="h-3.5 w-3.5 mr-1.5" /> Preview Draft
          </Button>
          <Button size="sm" onClick={publishDraft} disabled={publishing || !validation.valid}>
            <Upload className="h-3.5 w-3.5 mr-1.5" /> {publishing ? "Publishing..." : "Publish"}
          </Button>
        </div>
      </div>

      {errorMsg && <AdminErrorBanner message={errorMsg} onRetry={loadAll} />}

      {!validation.valid ? (
        <div className="p-3.5 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive space-y-1">
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="h-4 w-4" /> Validation Issues (Publish Blocked)
          </div>
          <ul className="list-disc pl-5">
            {validation.errors.map((e, idx) => (
              <li key={idx}>{e}</li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="p-3 rounded-lg bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 text-xs text-green-800 dark:text-green-300 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>Quiz configuration passes all schema, active-concern, and catalog validation rules.</span>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Quiz Header &amp; Output Limit</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <Label>Badge Label</Label>
              <Input
                value={draftConfig.badgeLabel}
                onChange={(e) => setDraftConfig((p) => ({ ...p, badgeLabel: e.target.value }))}
                className="mt-1"
              />
            </div>
            <div>
              <Label>Max Recommendations (1–12)</Label>
              <Input
                type="number"
                min={1}
                max={12}
                value={draftConfig.resultLimit}
                onChange={(e) =>
                  setDraftConfig((p) => ({ ...p, resultLimit: parseInt(e.target.value, 10) || 6 }))
                }
                className="mt-1 w-32 font-mono"
              />
            </div>
          </div>
          <div>
            <Label>Hero Headline</Label>
            <Input
              value={draftConfig.heroTitle}
              onChange={(e) => setDraftConfig((p) => ({ ...p, heroTitle: e.target.value }))}
              className="mt-1"
            />
          </div>
          <div>
            <Label>Hero Subtitle</Label>
            <Textarea
              rows={2}
              value={draftConfig.heroSubtitle}
              onChange={(e) => setDraftConfig((p) => ({ ...p, heroSubtitle: e.target.value }))}
              className="mt-1"
            />
          </div>
          <div>
            <Label>Version Notes</Label>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Summary of changes for version history..."
              className="mt-1"
            />
          </div>
        </CardContent>
      </Card>

      <div className="space-y-4">
        {draftConfig.steps.map((step, sIdx) => (
          <Card key={step.id}>
            <CardHeader className="py-3.5 px-5 border-b border-border/60 flex flex-row items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-semibold">
                  Step {sIdx + 1}: {step.title || step.id}
                </CardTitle>
                <CardDescription className="text-xs">
                  Type: <code className="bg-muted px-1 rounded">{step.type}</code> · Key:{" "}
                  <code className="bg-muted px-1 rounded">{step.key}</code>
                </CardDescription>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Switch
                    checked={step.enabled !== false}
                    onCheckedChange={(checked) => updateStep(sIdx, { enabled: checked })}
                    aria-label={`Toggle step ${step.title || step.id}`}
                  />
                  <span>{step.enabled !== false ? "Active" : "Disabled"}</span>
                </div>
                <Button variant="ghost" size="icon" disabled={sIdx === 0} onClick={() => moveStep(sIdx, -1)}>
                  <ArrowUp className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={sIdx === draftConfig.steps.length - 1}
                  onClick={() => moveStep(sIdx, 1)}
                >
                  <ArrowDown className="h-4 w-4" />
                </Button>
              </div>
            </CardHeader>
            <CardContent className="pt-4 space-y-4">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">Question Title</Label>
                  <Input
                    value={step.title}
                    onChange={(e) => updateStep(sIdx, { title: e.target.value })}
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs">Helper Subtitle</Label>
                  <Input
                    value={step.subtitle}
                    onChange={(e) => updateStep(sIdx, { subtitle: e.target.value })}
                    className="mt-1"
                  />
                </div>
              </div>

              {step.type === "concerns" && (
                <p className="text-xs text-muted-foreground">
                  Options automatically sync from active records in <strong>Admin → Health Concerns</strong>.
                </p>
              )}

              {step.type === "format" && (
                <p className="text-xs text-muted-foreground">
                  Options automatically derive from active in-stock <strong>Product Categories</strong>.
                </p>
              )}

              {step.type === "single_choice" && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Answer Choices &amp; Scoring Rules
                    </Label>
                    <Button type="button" variant="outline" size="sm" onClick={() => addOption(sIdx)}>
                      <Plus className="h-3.5 w-3.5 mr-1" /> Add Choice
                    </Button>
                  </div>
                  {(step.options || []).map((opt, oIdx) => (
                    <div key={opt.id} className="p-3 rounded-lg border border-border bg-muted/20 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <div>
                          <Label className="text-[11px]">Label</Label>
                          <Input
                            value={opt.label}
                            onChange={(e) => updateOption(sIdx, oIdx, { label: e.target.value })}
                            className="h-8 text-xs mt-0.5"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <Label className="text-[11px]">Description</Label>
                          <Input
                            value={opt.desc || ""}
                            onChange={(e) => updateOption(sIdx, oIdx, { desc: e.target.value })}
                            className="h-8 text-xs mt-0.5"
                          />
                        </div>
                        <div className="flex items-end gap-1.5">
                          <div className="flex-1">
                            <Label className="text-[11px]">Weight</Label>
                            <Input
                              type="number"
                              value={opt.weight ?? 1}
                              onChange={(e) =>
                                updateOption(sIdx, oIdx, { weight: parseInt(e.target.value, 10) || 0 })
                              }
                              className="h-8 text-xs font-mono mt-0.5"
                            />
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive"
                            onClick={() => removeOption(sIdx, oIdx)}
                            title="Remove choice"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div>
                          <Label className="text-[11px]">Target Concerns (comma-separated slugs)</Label>
                          <Input
                            value={(opt.targetConcerns || []).join(", ")}
                            onChange={(e) =>
                              updateOption(sIdx, oIdx, {
                                targetConcerns: e.target.value
                                  .split(",")
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder="immunity, sleep-care"
                            className="h-8 text-xs font-mono mt-0.5"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px]">Product Keywords (comma-separated)</Label>
                          <Input
                            value={(opt.keywords || []).join(", ")}
                            onChange={(e) =>
                              updateOption(sIdx, oIdx, {
                                keywords: e.target.value
                                  .split(",")
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder="calm, fiber, vitamins"
                            className="h-8 text-xs mt-0.5"
                          />
                        </div>
                        <div>
                          <Label className="text-[11px]">Recommendation Reason Copy</Label>
                          <Input
                            value={opt.reason || ""}
                            onChange={(e) => updateOption(sIdx, oIdx, { reason: e.target.value })}
                            className="h-8 text-xs mt-0.5"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Version History &amp; Rollback</CardTitle>
          <CardDescription className="text-xs">
            Roll back immediately to any previously archived version.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {versions.length === 0 ? (
            <p className="text-xs text-muted-foreground">No saved versions yet.</p>
          ) : (
            versions.map((v) => (
              <div
                key={v.id}
                className="p-3 rounded-lg border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div>
                  <div className="flex items-center gap-2 font-semibold">
                    <span>Version v{v.version_number}</span>
                    <Badge
                      variant={v.status === "published" ? "default" : v.status === "draft" ? "secondary" : "outline"}
                      className="capitalize text-[10px]"
                    >
                      {v.status}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground mt-0.5">{v.notes || v.title}</p>
                </div>
                {v.status === "archived" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => rollbackToVersion(v)}
                    disabled={publishing}
                  >
                    <RotateCcw className="h-3.5 w-3.5 mr-1.5" /> Rollback to v{v.version_number}
                  </Button>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default AdminQuiz;
