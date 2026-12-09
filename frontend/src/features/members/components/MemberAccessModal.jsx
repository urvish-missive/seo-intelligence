// frontend/src/features/members/components/MemberAccessModal.jsx
// Super Admin / Admin: choose a member's clients and the pages they can open.

import React, { useEffect, useState } from 'react';
import Modal from '../../../components/common/Modal.jsx';
import AccessPicker from './AccessPicker.jsx';
import WebsitePagesPicker from './WebsitePagesPicker.jsx';
import { useGetMemberAccessQuery, useUpdateMemberAccessMutation } from '../membersApi.js';
import { AlertCircle } from 'lucide-react';

export default function MemberAccessModal({ member, workspaceId, onClose, onSaved }) {
  const { data, isFetching, error } = useGetMemberAccessQuery(
    { workspaceId, memberId: member?.id },
    { skip: !member, refetchOnMountOrArgChange: true }
  );
  const [save, { isLoading: isSaving }] = useUpdateMemberAccessMutation();
  const [value, setValue] = useState({ clientIds: [], allowedPages: null, allowedUrls: {} });
  const [saveError, setSaveError] = useState('');

  const access = data?.data;
  useEffect(() => {
    if (access) {
      setValue({ clientIds: access.clients.filter((c) => c.assigned).map((c) => c.id), allowedPages: access.allowedPages, allowedUrls: access.allowedUrls || {} });
      setSaveError('');
    }
  }, [access]);

  const submit = async () => {
    setSaveError('');
    const empty = Object.entries(value.allowedUrls || {}).find(([, urls]) => !urls.length);
    if (empty) return setSaveError('A website is set to "Only these pages" with no pages chosen. Choose pages or switch it to All pages.');
    try {
      await save({ workspaceId, memberId: member.id, ...value }).unwrap();
      onSaved?.(`Access updated for ${member.name}.`);
      onClose();
    } catch (err) {
      setSaveError(err?.data?.message || 'Could not save access.');
    }
  };

  return (
    <Modal isOpen={Boolean(member)} onClose={onClose} title={member ? `Access for ${member.name}` : 'Access'} maxWidth="max-w-3xl">
      {isFetching && !access ? (
        <div className="p-8 text-center text-sm text-surface-400">Loading…</div>
      ) : error ? (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs">{error?.data?.message || 'Could not load access.'}</div>
      ) : access ? (
        <div className="space-y-4">
          <p className="text-xs text-surface-500">
            {access.member.email} · <strong>{access.member.role.name}</strong>. They will only see the clients ticked here and
            only the pages ticked here. Changes apply when they next open or return to the app.
          </p>
          {!access.editable && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-xs">
              You can't change this member's access (workspace owner, yourself, or a Super Admin).
            </div>
          )}
          {saveError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>{saveError}</span>
            </div>
          )}
          <AccessPicker
            clients={access.clients}
            value={value}
            onChange={setValue}
            seesAllClients={access.seesAllClients}
            disabled={!access.editable}
          />
          {!access.seesAllClients && (
            <WebsitePagesPicker
              workspaceId={workspaceId}
              clients={access.clients}
              clientIds={value.clientIds}
              value={value.allowedUrls}
              onChange={(allowedUrls) => setValue((v) => ({ ...v, allowedUrls }))}
              disabled={!access.editable}
            />
          )}
          <div className="flex justify-end gap-2 pt-2 border-t border-surface-100">
            <button type="button" onClick={onClose} className="btn-secondary">
              Cancel
            </button>
            {access.editable && (
              <button type="button" onClick={submit} disabled={isSaving} className="btn-primary">
                {isSaving ? 'Saving…' : 'Save access'}
              </button>
            )}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
