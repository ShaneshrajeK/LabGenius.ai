"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import type {
  ConstraintType,
  ExperimentalConstraintSpec,
  ExperimentSchemaConfig,
  ExperimentVariableSpec,
  VariableRole,
  VariableType,
} from "@/lib/api-client";
import { validateConstraintDraft, validateVariableDraft } from "@/lib/schema-validation";

interface ExperimentSchemaEditorProps {
  schema: ExperimentSchemaConfig;
  isReadOnly?: boolean;
  isSaving?: boolean;
  onSaveSchema: (nextSchema: ExperimentSchemaConfig) => Promise<void> | void;
}

export function ExperimentSchemaEditor({
  schema,
  isReadOnly = false,
  isSaving = false,
  onSaveSchema,
}: ExperimentSchemaEditorProps) {
  const [role, setRole] = useState<VariableRole>("independent");
  const [keyInput, setKeyInput] = useState("");
  const [labelInput, setLabelInput] = useState("");
  const [varType, setVarType] = useState<VariableType>("numerical");
  const [unitInput, setUnitInput] = useState("");
  const [requiredFlag, setRequiredFlag] = useState(false);
  const [minInput, setMinInput] = useState("");
  const [maxInput, setMaxInput] = useState("");
  const [allowedValuesInput, setAllowedValuesInput] = useState("");
  const [descriptionInput, setDescriptionInput] = useState("");
  const [varError, setVarError] = useState<string | null>(null);

  const [constraintId, setConstraintId] = useState("");
  const [constraintName, setConstraintName] = useState("");
  const [constraintType, setConstraintType] = useState<ConstraintType>("range_bound");
  const [constraintExpr, setConstraintExpr] = useState("");
  const [constraintVars, setConstraintVars] = useState<string[]>([]);
  const [constraintDesc, setConstraintDesc] = useState("");
  const [constraintError, setConstraintError] = useState<string | null>(null);

  const allVariables = useMemo(
    () => [...schema.independent_variables, ...schema.dependent_variables],
    [schema]
  );
  const allKeys = useMemo(() => new Set(allVariables.map((v) => v.key)), [allVariables]);
  const existingConstraintIds = useMemo(
    () => new Set(schema.constraints.map((c) => c.id)),
    [schema.constraints]
  );

  async function handleAddVariable(e: FormEvent) {
    e.preventDefault();
    if (isReadOnly) return;
    setVarError(null);

    const parsedMin = minInput.trim() === "" ? null : Number(minInput);
    const parsedMax = maxInput.trim() === "" ? null : Number(maxInput);

    if (varType === "numerical" && minInput.trim() !== "" && Number.isNaN(parsedMin)) {
      setVarError("min_value must be a valid number.");
      return;
    }
    if (varType === "numerical" && maxInput.trim() !== "" && Number.isNaN(parsedMax)) {
      setVarError("max_value must be a valid number.");
      return;
    }

    const draft: ExperimentVariableSpec = {
      key: keyInput.trim().toLowerCase(),
      label: labelInput.trim(),
      role,
      variable_type: varType,
      unit: unitInput.trim() || null,
      required: requiredFlag,
      min_value: varType === "numerical" ? parsedMin : null,
      max_value: varType === "numerical" ? parsedMax : null,
      allowed_values:
        varType === "categorical"
          ? allowedValuesInput
              .split(",")
              .map((v) => v.trim())
              .filter(Boolean)
          : null,
      description: descriptionInput.trim() || null,
    };

    const validationMsg = validateVariableDraft(draft, allKeys);
    if (validationMsg) {
      setVarError(validationMsg);
      return;
    }

    const nextSchema: ExperimentSchemaConfig = {
      independent_variables:
        role === "independent"
          ? [...schema.independent_variables, draft]
          : schema.independent_variables,
      dependent_variables:
        role === "dependent"
          ? [...schema.dependent_variables, draft]
          : schema.dependent_variables,
      constraints: schema.constraints,
    };

    await onSaveSchema(nextSchema);
    setKeyInput("");
    setLabelInput("");
    setUnitInput("");
    setRequiredFlag(false);
    setMinInput("");
    setMaxInput("");
    setAllowedValuesInput("");
    setDescriptionInput("");
  }

  async function handleRemoveVariable(targetRole: VariableRole, targetKey: string) {
    if (isReadOnly) return;
    const nextIndependent =
      targetRole === "independent"
        ? schema.independent_variables.filter((v) => v.key !== targetKey)
        : schema.independent_variables;
    const nextDependent =
      targetRole === "dependent"
        ? schema.dependent_variables.filter((v) => v.key !== targetKey)
        : schema.dependent_variables;
    const remainingKeys = new Set(
      [...nextIndependent, ...nextDependent].map((v) => v.key)
    );
    const nextConstraints = schema.constraints
      .map((c) => ({
        ...c,
        variable_keys: c.variable_keys.filter((k) => remainingKeys.has(k)),
      }))
      .filter((c) => c.variable_keys.length > 0);

    await onSaveSchema({
      independent_variables: nextIndependent,
      dependent_variables: nextDependent,
      constraints: nextConstraints,
    });
  }

  async function handleAddConstraint(e: FormEvent) {
    e.preventDefault();
    if (isReadOnly) return;
    setConstraintError(null);

    const draft: ExperimentalConstraintSpec = {
      id: constraintId.trim().toLowerCase(),
      name: constraintName.trim(),
      constraint_type: constraintType,
      expression: constraintExpr.trim(),
      variable_keys: constraintVars,
      description: constraintDesc.trim() || null,
    };

    const err = validateConstraintDraft(draft, allKeys, existingConstraintIds);
    if (err) {
      setConstraintError(err);
      return;
    }

    await onSaveSchema({
      ...schema,
      constraints: [...schema.constraints, draft],
    });
    setConstraintId("");
    setConstraintName("");
    setConstraintExpr("");
    setConstraintVars([]);
    setConstraintDesc("");
  }

  async function handleRemoveConstraint(targetId: string) {
    if (isReadOnly) return;
    await onSaveSchema({
      ...schema,
      constraints: schema.constraints.filter((c) => c.id !== targetId),
    });
  }

  function toggleConstraintVar(varKey: string) {
    setConstraintVars((prev) =>
      prev.includes(varKey) ? prev.filter((k) => k !== varKey) : [...prev, varKey]
    );
  }

  const renderVariableTable = (
    heading: string,
    emptyText: string,
    targetRole: VariableRole,
    items: ExperimentVariableSpec[]
  ) => (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <h4 className="text-sm font-semibold text-slate-900">{heading}</h4>
        <span className="font-mono text-xs text-slate-500 tabular-nums">
          {items.length} declared
        </span>
      </div>
      <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
        {items.length === 0 ? (
          <div className="p-4 text-xs text-slate-500">{emptyText}</div>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                <th className="px-4 py-2">Key / Label</th>
                <th className="px-4 py-2">Type</th>
                <th className="px-4 py-2">Unit</th>
                <th className="px-4 py-2">Bounds or Allowed Values</th>
                <th className="px-4 py-2">Requirement</th>
                {!isReadOnly && <th className="px-4 py-2 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => (
                <tr key={item.key}>
                  <td className="px-4 py-2.5">
                    <div className="font-mono font-semibold text-slate-900">{item.key}</div>
                    <div className="text-slate-600">{item.label}</div>
                    {item.description && (
                      <div className="text-slate-500 mt-0.5">{item.description}</div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-700">{item.variable_type}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-600">{item.unit ?? "—"}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-700 tabular-nums">
                    {item.variable_type === "numerical"
                      ? `[${item.min_value ?? "-∞"}, ${item.max_value ?? "+∞"}]`
                      : (item.allowed_values ?? []).join(" · ")}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">
                    {item.required ? "Required" : "Optional"}
                  </td>
                  {!isReadOnly && (
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => handleRemoveVariable(targetRole, item.key)}
                        className="inline-flex items-center gap-1 text-red-700 hover:text-red-900 disabled:opacity-50"
                        aria-label={`Remove variable ${item.key}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Remove
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        {renderVariableTable(
          "Independent Variables (Inputs & Control Parameters)",
          "No independent variables configured yet. Add numerical or categorical variables below — no parameters are globally forced.",
          "independent",
          schema.independent_variables
        )}
        {renderVariableTable(
          "Dependent Variables (Measured Outcomes & Targets)",
          "No dependent variables configured yet. Add response metrics such as yield, selectivity, absorbance, or custom targets.",
          "dependent",
          schema.dependent_variables
        )}
      </div>

      {!isReadOnly && (
        <form
          onSubmit={handleAddVariable}
          className="rounded-lg border border-slate-200 bg-slate-50 p-5 space-y-4"
        >
          <div className="space-y-0.5">
            <h4 className="text-sm font-semibold text-slate-900">
              Add Variable to Experiment Schema
            </h4>
            <p className="text-xs text-slate-600">
              Define any domain-appropriate independent or dependent parameter with explicit units
              and range or categorical constraints.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700">Role</span>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as VariableRole)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              >
                <option value="independent">Independent</option>
                <option value="dependent">Dependent</option>
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700">Parameter Key</span>
              <input
                type="text"
                required
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder="e.g. photon_flux"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700">Display Label</span>
              <input
                type="text"
                required
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="e.g. Photon Flux"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700">Type</span>
              <select
                value={varType}
                onChange={(e) => setVarType(e.target.value as VariableType)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              >
                <option value="numerical">Numerical</option>
                <option value="categorical">Categorical</option>
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700">Unit (optional)</span>
              <input
                type="text"
                value={unitInput}
                onChange={(e) => setUnitInput(e.target.value)}
                placeholder="e.g. mW/cm², %, mol/L"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
              />
            </label>

            {varType === "numerical" ? (
              <>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-700">Min Value</span>
                  <input
                    type="number"
                    step="any"
                    value={minInput}
                    onChange={(e) => setMinInput(e.target.value)}
                    placeholder="Lower bound"
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-slate-700">Max Value</span>
                  <input
                    type="number"
                    step="any"
                    value={maxInput}
                    onChange={(e) => setMaxInput(e.target.value)}
                    placeholder="Upper bound"
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                  />
                </label>
              </>
            ) : (
              <label className="sm:col-span-2 space-y-1 text-xs">
                <span className="font-medium text-slate-700">
                  Allowed Values (comma-separated)
                </span>
                <input
                  type="text"
                  required
                  value={allowedValuesInput}
                  onChange={(e) => setAllowedValuesInput(e.target.value)}
                  placeholder="e.g. THF, MeCN, EtOH"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                />
              </label>
            )}

            <label className="flex items-center gap-2 text-xs pt-5">
              <input
                type="checkbox"
                checked={requiredFlag}
                onChange={(e) => setRequiredFlag(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#2563EB]"
              />
              <span className="font-medium text-slate-700">Required in experiment runs</span>
            </label>
          </div>

          <label className="block space-y-1 text-xs">
            <span className="font-medium text-slate-700">Notes / Definition (optional)</span>
            <input
              type="text"
              value={descriptionInput}
              onChange={(e) => setDescriptionInput(e.target.value)}
              placeholder="Measurement protocol or physical meaning"
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
            />
          </label>

          {varError && <p className="font-mono text-xs text-red-700">{varError}</p>}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Variable
            </button>
          </div>
        </form>
      )}

      <div className="space-y-4">
        <div className="flex items-baseline justify-between">
          <h4 className="text-sm font-semibold text-slate-900">Experimental Constraints</h4>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {schema.constraints.length} active
          </span>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
          {schema.constraints.length === 0 ? (
            <div className="p-4 text-xs text-slate-500">
              No experimental constraints defined. Add constraints binding declared variables below.
            </div>
          ) : (
            schema.constraints.map((c) => (
              <div key={c.id} className="p-4 flex items-start justify-between gap-4 text-xs">
                <div className="space-y-1">
                  <div className="font-semibold text-slate-900">
                    {c.name}{" "}
                    <span className="font-mono font-normal text-slate-500">
                      · {c.id} · {c.constraint_type}
                    </span>
                  </div>
                  <div className="font-mono text-slate-800">{c.expression}</div>
                  <div className="text-slate-500">
                    Variables:{" "}
                    <span className="font-mono text-slate-700">
                      {c.variable_keys.join(", ")}
                    </span>
                    {c.description ? ` · ${c.description}` : ""}
                  </div>
                </div>
                {!isReadOnly && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleRemoveConstraint(c.id)}
                    className="inline-flex items-center gap-1 text-red-700 hover:text-red-900 shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove
                  </button>
                )}
              </div>
            ))
          )}
        </div>

        {!isReadOnly && allVariables.length > 0 && (
          <form
            onSubmit={handleAddConstraint}
            className="rounded-lg border border-slate-200 bg-slate-50 p-5 space-y-4"
          >
            <h5 className="text-sm font-semibold text-slate-900">Add Experimental Constraint</h5>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Constraint ID</span>
                <input
                  type="text"
                  required
                  value={constraintId}
                  onChange={(e) => setConstraintId(e.target.value)}
                  placeholder="e.g. safe_flux_cap"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Constraint Name</span>
                <input
                  type="text"
                  required
                  value={constraintName}
                  onChange={(e) => setConstraintName(e.target.value)}
                  placeholder="e.g. Maximum thermal load"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Constraint Type</span>
                <select
                  value={constraintType}
                  onChange={(e) => setConstraintType(e.target.value as ConstraintType)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="range_bound">range_bound</option>
                  <option value="linear_sum">linear_sum</option>
                  <option value="exclusion">exclusion</option>
                  <option value="conditional">conditional</option>
                  <option value="custom">custom</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700">Rule Expression</span>
              <input
                type="text"
                required
                value={constraintExpr}
                onChange={(e) => setConstraintExpr(e.target.value)}
                placeholder="e.g. ligand_eq + substrate_eq <= 2.5"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
              />
            </label>

            <div className="space-y-1.5 text-xs">
              <span className="font-medium text-slate-700">Bound Schema Variables</span>
              <div className="flex flex-wrap gap-3">
                {allVariables.map((v) => (
                  <label key={v.key} className="inline-flex items-center gap-1.5 text-slate-700">
                    <input
                      type="checkbox"
                      checked={constraintVars.includes(v.key)}
                      onChange={() => toggleConstraintVar(v.key)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                    />
                    <span className="font-mono">{v.key}</span>
                  </label>
                ))}
              </div>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700">Rationale (optional)</span>
              <input
                type="text"
                value={constraintDesc}
                onChange={(e) => setConstraintDesc(e.target.value)}
                placeholder="Safety, solubility, or equipment limitation note"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              />
            </label>

            {constraintError && <p className="font-mono text-xs text-red-700">{constraintError}</p>}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Constraint
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
