'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { request } from './api';

export type Params = Record<string, string | number | boolean | null | undefined>;

export function withParams(path: string, params: Params = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

export const send = <T = unknown>(method: string, path: string, body?: unknown): Promise<T> =>
  request(`/api${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** Reads one API path. The path and its parameters are the cache key. */
export function useApi<T>(
  path: string | null,
  params?: Params,
  /** Milliseconds until the next read, or false. For work that runs in the background. */
  every?: (data: T | undefined) => number | false,
) {
  return useQuery<T>({
    queryKey: [path, params ?? {}],
    queryFn: () => request(withParams(`/api${path}`, params)),
    enabled: path !== null,
    placeholderData: keepPreviousData,
    refetchInterval: every ? (query) => every(query.state.data) : false,
  });
}

/**
 * Runs a change, then refreshes everything on screen. Errors show as a toast,
 * so no failed change is silent.
 */
export function useAction<Input = void, Output = unknown>(
  run: (input: Input) => Promise<Output>,
  options: {
    success?: string | ((output: Output, input: Input) => string);
    onSuccess?: (output: Output, input: Input) => void;
  } = {},
) {
  const client = useQueryClient();
  return useMutation<Output, Error, Input>({
    mutationFn: run,
    onSuccess: (output, input) => {
      const { success } = options;
      if (success) toast.success(typeof success === 'string' ? success : success(output, input));
      options.onSuccess?.(output, input);
      return client.invalidateQueries();
    },
    onError: (error) => toast.error(error.message),
  });
}
