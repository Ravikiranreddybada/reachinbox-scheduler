'use client';
import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { send, useAction, useApi } from '@/lib/query';
import { Button } from '../ui/primitives';

interface Summary {
  points: string[];
  wants: string;
  nextStep: string;
}

/** A conversation in a few points, on request. It is not stored. */
export function ThreadSummary({ threadId }: { threadId: string }) {
  const enabled = useApi<{ enabled: boolean }>('/ai').data?.enabled;
  const [summary, setSummary] = useState<Summary | null>(null);
  const write = useAction(() => send<Summary>('POST', '/ai/summary', { threadId }), {
    onSuccess: setSummary,
  });
  if (!enabled) return null;
  if (!summary) {
    return (
      <Button size="sm" variant="soft" busy={write.isPending} onClick={() => write.mutate()}>
        <Sparkles size={14} aria-hidden /> Summarise
      </Button>
    );
  }
  return (
    <section
      aria-label="AI summary"
      className="rounded-xl border border-primary-500/40 bg-primary-50/60 p-4 text-sm"
    >
      <h3 className="flex items-center gap-2 font-semibold">
        <Sparkles size={14} className="text-primary-600" aria-hidden /> Summary by AI
      </h3>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {summary.points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
      <p className="mt-2">
        <b className="font-semibold">They want:</b> {summary.wants}
      </p>
      <p className="mt-1">
        <b className="font-semibold">Next step:</b> {summary.nextStep}
      </p>
    </section>
  );
}
