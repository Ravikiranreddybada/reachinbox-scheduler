'use client';
import { useEffect, useState } from 'react';
import { request } from './api';

/** Whether this server can email a reset link. Undefined until it has answered. */
export function usePasswordReset(): boolean | undefined {
  const [available, setAvailable] = useState<boolean>();
  useEffect(() => {
    request('/auth/options')
      .then((options) =>
        setAvailable(Boolean((options as { passwordReset?: boolean }).passwordReset)),
      )
      .catch(() => undefined);
  }, []);
  return available;
}
