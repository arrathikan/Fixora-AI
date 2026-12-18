"use client";

import { useId, useRef } from "react";

export function ConfirmDelete({ csrf, deviceId, recordId, name }: { csrf: string; deviceId: string; recordId?: string; name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const description = useId();
  const action = recordId ? "Delete record" : "Delete device";
  return <>
    <button className="button button-outline" type="button" aria-label={`${action} ${name}`} onClick={() => dialog.current?.showModal()}>{action}</button>
    <dialog ref={dialog} className="passport-dialog" aria-labelledby={title} aria-describedby={description}>
      <h2 id={title}>{action}?</h2>
      <p id={description}>{recordId ? `Remove the record “${name}”?` : `Remove “${name}” and all of its passport records?`}</p>
      <form action="/api/devices" method="post" className="auth-actions">
        <input type="hidden" name="csrf" value={csrf} /><input type="hidden" name="device_id" value={deviceId} />
        <input type="hidden" name="operation" value={recordId ? "delete-record" : "delete"} />
        {recordId && <input type="hidden" name="record_id" value={recordId} />}
        <button className="button button-outline" type="button" autoFocus onClick={() => dialog.current?.close()}>Cancel</button>
        <button className="button button-primary" type="submit">Confirm deletion</button>
      </form>
    </dialog>
  </>;
}
