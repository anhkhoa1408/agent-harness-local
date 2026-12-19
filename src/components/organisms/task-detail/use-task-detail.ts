"use client";
import { useRef, useState } from "react";
import type { ControlCommand, Event } from "@/presentation/dto";
import { api } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import type { TaskDetail } from "@/presentation/dto";

const detailPollIntervalMs = 1000;

// Polls the task detail and appends new events after the last seen sequence.
export function useTaskDetail(id: string) {
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const cursor = useRef(0);

  async function load() {
    try {
      const [nextDetail, newEvents] = await Promise.all([
        api<TaskDetail>(`tasks/${id}`),
        api<Event[]>(`tasks/${id}/events?after=${cursor.current}`),
      ]);
      setDetail(nextDetail);

      if (newEvents.length) {
        cursor.current = newEvents.at(-1)!.seq;
        setEvents((previous) => {
          const seen = new Set(previous.map((event) => event.seq));

          return [
            ...previous,
            ...newEvents.filter((event) => {
              if (seen.has(event.seq)) return false;
              seen.add(event.seq);

              return true;
            }),
          ];
        });
      }
    } catch (loadError) {
      setError(String(loadError));
    }
  }

  usePolling(load, detailPollIntervalMs, id);

  // Reads the latest revision right before sending, so the command is not
  // rejected for a revision the last poll has not seen yet.
  async function command(kind: ControlCommand["kind"], payload: unknown = {}) {
    if (!detail || busy) return;
    setBusy(true);
    setError("");

    try {
      const latest = await api<TaskDetail>(`tasks/${id}`);
      await api(`tasks/${id}/commands`, "POST", {
        id: crypto.randomUUID(),
        kind,
        expectedRevision: latest.task.revision,
        payload,
      });
      await load();
    } catch (commandError) {
      setError(String(commandError));
    } finally {
      setBusy(false);
    }
  }

  return { detail, events, error, busy, command };
}
