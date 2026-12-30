"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import type {
  ExperimentSchemaConfig,
  QuestionStatus,
  ResearchQuestionData,
} from "@/lib/api-client";

interface ObjectiveAndQuestionsEditorProps {
  researchObjective: string | null;
  questions: ResearchQuestionData[];
  schema: ExperimentSchemaConfig;
  isReadOnly?: boolean;
  isSaving?: boolean;
  onSaveObjective: (objective: string | null) => Promise<void> | void;
  onCreateQuestion: (payload: {
    question_text: string;
    objective: string | null;
    rationale: string | null;
    target_metric: string | null;
    priority: number;
  }) => Promise<void> | void;
  onUpdateQuestionStatus: (
    questionId: string,
    status: QuestionStatus
  ) => Promise<void> | void;
  onDeleteQuestion: (questionId: string) => Promise<void> | void;
}

export function ObjectiveAndQuestionsEditor({
  researchObjective,
  questions,
  schema,
  isReadOnly = false,
  isSaving = false,
  onSaveObjective,
  onCreateQuestion,
  onUpdateQuestionStatus,
  onDeleteQuestion,
}: ObjectiveAndQuestionsEditorProps) {
  const [objectiveDraft, setObjectiveDraft] = useState(researchObjective ?? "");
  const [questionText, setQuestionText] = useState("");
  const [questionObjective, setQuestionObjective] = useState("");
  const [questionRationale, setQuestionRationale] = useState("");
  const [targetMetric, setTargetMetric] = useState("");
  const [priority, setPriority] = useState(1);

  useEffect(() => {
    setObjectiveDraft(researchObjective ?? "");
  }, [researchObjective]);

  const declaredMetrics = [
    ...schema.dependent_variables,
    ...schema.independent_variables,
  ];

  async function handleObjectiveSubmit(e: FormEvent) {
    e.preventDefault();
    if (isReadOnly) return;
    await onSaveObjective(objectiveDraft.trim() || null);
  }

  async function handleQuestionSubmit(e: FormEvent) {
    e.preventDefault();
    if (isReadOnly) return;
    await onCreateQuestion({
      question_text: questionText.trim(),
      objective: questionObjective.trim() || null,
      rationale: questionRationale.trim() || null,
      target_metric: targetMetric.trim() || null,
      priority,
    });
    setQuestionText("");
    setQuestionObjective("");
    setQuestionRationale("");
    setTargetMetric("");
    setPriority(1);
  }

  return (
    <div className="space-y-8">
      <form
        onSubmit={handleObjectiveSubmit}
        className="rounded-lg border border-slate-200 bg-white p-5 space-y-3"
      >
        <div className="flex items-baseline justify-between gap-4">
          <h4 className="text-sm font-semibold text-slate-900">
            Primary Research Objective
          </h4>
          <span className="text-xs text-slate-500">
            Guides hypothesis framing and target selection
          </span>
        </div>
        <textarea
          rows={3}
          disabled={isReadOnly}
          value={objectiveDraft}
          onChange={(e) => setObjectiveDraft(e.target.value)}
          placeholder="Describe the measurable scientific goal, baseline comparison, and success criteria for this project."
          className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs leading-relaxed text-slate-900 disabled:bg-slate-50"
        />
        {!isReadOnly && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-md bg-[#2563EB] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              Save Research Objective
            </button>
          </div>
        )}
      </form>

      <div className="space-y-4">
        <div className="flex items-baseline justify-between">
          <h4 className="text-sm font-semibold text-slate-900">Research Questions</h4>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {questions.length} recorded
          </span>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
          {questions.length === 0 ? (
            <div className="p-4 text-xs text-slate-500">
              No research questions recorded yet. Add structured questions below.
            </div>
          ) : (
            questions.map((q) => (
              <div key={q.id} className="p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="font-semibold text-slate-900">{q.question_text}</div>
                    <div className="text-slate-500">
                      Priority P{q.priority}
                      {q.target_metric ? ` · Target: ${q.target_metric}` : ""}
                      {q.objective ? ` · Objective: ${q.objective}` : ""}
                    </div>
                    {q.rationale && (
                      <p className="text-slate-600 leading-relaxed">{q.rationale}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <select
                      aria-label={`Status for question ${q.question_text}`}
                      disabled={isReadOnly || isSaving}
                      value={q.status}
                      onChange={(e) =>
                        onUpdateQuestionStatus(q.id, e.target.value as QuestionStatus)
                      }
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-800 disabled:bg-slate-50"
                    >
                      <option value="open">open</option>
                      <option value="investigating">investigating</option>
                      <option value="answered">answered</option>
                      <option value="deferred">deferred</option>
                    </select>
                    {!isReadOnly && (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => onDeleteQuestion(q.id)}
                        className="inline-flex items-center gap-1 text-red-700 hover:text-red-900"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {!isReadOnly && (
          <form
            onSubmit={handleQuestionSubmit}
            className="rounded-lg border border-slate-200 bg-slate-50 p-5 space-y-3"
          >
            <h5 className="text-sm font-semibold text-slate-900">Add Research Question</h5>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700">Question</span>
              <input
                type="text"
                required
                minLength={5}
                value={questionText}
                onChange={(e) => setQuestionText(e.target.value)}
                placeholder="e.g. Does ligand cone angle shift regioselectivity above 85%?"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Sub-objective (optional)</span>
                <input
                  type="text"
                  value={questionObjective}
                  onChange={(e) => setQuestionObjective(e.target.value)}
                  placeholder="Specific measurable sub-goal"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-700">Target Variable (optional)</span>
                {declaredMetrics.length > 0 ? (
                  <select
                    value={targetMetric}
                    onChange={(e) => setTargetMetric(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                  >
                    <option value="">None linked</option>
                    {declaredMetrics.map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.key} ({m.role})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={targetMetric}
                    onChange={(e) => setTargetMetric(e.target.value)}
                    placeholder="e.g. yield_pct"
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                  />
                )}
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-700">Priority (1 = Highest)</span>
                <select
                  value={priority}
                  onChange={(e) => setPriority(Number(e.target.value))}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                >
                  {[1, 2, 3, 4, 5].map((p) => (
                    <option key={p} value={p}>
                      P{p}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700">Scientific Rationale (optional)</span>
              <input
                type="text"
                value={questionRationale}
                onChange={(e) => setQuestionRationale(e.target.value)}
                placeholder="Mechanistic or literature justification"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              />
            </label>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Question
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
