"use client";

import type { ProjectHistoryEntry } from "@/lib/api-client";

interface ProjectHistoryTimelineProps {
  entries: ProjectHistoryEntry[];
}

export function ProjectHistoryTimeline({ entries }: ProjectHistoryTimelineProps) {
  const ordered = [...entries].reverse();

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h4 className="text-sm font-semibold text-slate-900">
          Project Research History
        </h4>
        <span className="font-mono text-xs text-slate-500 tabular-nums">
          {ordered.length} events
        </span>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
        {ordered.length === 0 ? (
          <div className="p-4 text-xs text-slate-500">No history events recorded yet.</div>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                <th className="px-4 py-2">Timestamp (UTC)</th>
                <th className="px-4 py-2">Event</th>
                <th className="px-4 py-2">Summary</th>
                <th className="px-4 py-2">Changed Fields</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ordered.map((entry, idx) => (
                <tr key={`${entry.timestamp}-${entry.event_type}-${idx}`}>
                  <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                    {entry.timestamp.replace("T", " ").slice(0, 19)}
                  </td>
                  <td className="px-4 py-2.5 font-mono font-medium text-slate-800 whitespace-nowrap">
                    {entry.event_type}
                  </td>
                  <td className="px-4 py-2.5 text-slate-700">{entry.summary}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-500">
                    {entry.changed_fields.length > 0 ? entry.changed_fields.join(", ") : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
