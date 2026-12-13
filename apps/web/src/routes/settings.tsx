import { PASSWORD_MIN_LENGTH, type LlmAccessMode, type UserSettings } from '@aether/shared';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { requireSignedIn } from '../auth/auth';
import { authApi, settingsApi } from '../net/api';
import { FormField } from '../ui/account/forms';
import { GHOST_BUTTON, PRIMARY_BUTTON, formErrors } from '../ui/account/form-utils';
import { useAssistantStore } from '../ui/assistant/assistant-store';
import { AppHeader } from '../ui/header/AppHeader';
import { ServerStatus } from '../ui/header/ServerStatus';
import { ModelPicker } from '../ui/models/ModelPicker';

export const Route = createFileRoute('/settings')({
  beforeLoad: requireSignedIn,
  loader: () => settingsApi.get(),
  head: () => ({ meta: [{ title: 'Settings · AetherCouncil' }] }),
  component: SettingsPage,
});

const ACCESS: Record<LlmAccessMode, { label: string; text: string; tone: string }> = {
  'own-key': {
    label: 'Your OpenRouter key',
    text: 'Your sessions and the assistant call models with your key; OpenRouter bills your account.',
    tone: 'text-success',
  },
  platform: {
    label: "This server's models",
    text: "This server's operator pays for model calls. Save a key of your own to use your OpenRouter account instead.",
    tone: 'text-accent',
  },
  demo: {
    label: 'Demo mode',
    text: 'No model is called: sessions run on the offline demo engine and the assistant understands fixed commands. Save an OpenRouter key to run councils on real models.',
    tone: 'text-status-flagged',
  },
};

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function SettingsPage() {
  const { user } = Route.useRouteContext();
  const [settings, setSettings] = useState<UserSettings>(Route.useLoaderData());
  const access = ACCESS[settings.llmAccess];

  return (
    <>
      <AppHeader right={<ServerStatus />} />
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-3 sm:p-4">
        <div className="px-1">
          <h1 className="font-display text-2xl font-semibold text-ink">Settings</h1>
          <p className="text-sm text-muted">
            Signed in as <span className="text-ink">{user.displayName}</span> ({user.email}) ·
            member since {dateFormat.format(new Date(user.createdAt))}
          </p>
        </div>

        <section className="panel flex flex-col gap-3 p-4" aria-labelledby="access-heading">
          <h2 id="access-heading" className="font-display text-lg font-semibold text-ink">
            Model access
          </h2>
          <p className="text-sm" data-testid="llm-access" data-mode={settings.llmAccess}>
            <span className={`font-semibold ${access.tone}`}>{access.label}.</span>{' '}
            <span className="text-muted">{access.text}</span>
          </p>
          <OpenRouterKey settings={settings} onSaved={setSettings} />
        </section>

        <DefaultModels settings={settings} onSaved={setSettings} />

        <ChangePassword />
      </main>
    </>
  );
}

function OpenRouterKey({
  settings,
  onSaved,
}: {
  settings: UserSettings;
  onSaved: (settings: UserSettings) => void;
}) {
  const router = useRouter();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string; field?: string } | null>(null);
  const saved = settings.openrouterKey;

  const run = async (action: () => Promise<UserSettings>, done: string, failed: string) => {
    setBusy(true);
    setStatus(null);
    try {
      onSaved(await action());
      setKey('');
      setStatus({ ok: true, text: done });
      // Which engine and assistant brain apply has changed.
      void useAssistantStore.getState().refreshStatus();
      void router.invalidate();
    } catch (error) {
      const { message, fields } = formErrors(error, failed);
      setStatus({
        ok: false,
        text: fields.key ?? message,
        ...(fields.key ? { field: fields.key } : {}),
      });
    } finally {
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(
      () => settingsApi.saveKey(key.trim()),
      'Key checked with OpenRouter and saved.',
      'The key could not be saved.',
    );
  };

  if (!settings.keyStorageAvailable)
    return (
      <p role="status" className="rounded-md border border-line px-3 py-2 text-sm text-muted">
        This server cannot store keys yet: its operator has not set <code>AUTH_SECRET</code>.
      </p>
    );

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3">
      <h3 className="text-sm font-semibold text-ink">OpenRouter key</h3>
      {saved ? (
        <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="saved-key">
          <span className="font-mono text-ink">sk-or-…{saved.last4}</span>
          <span className="text-faint">saved {dateFormat.format(new Date(saved.savedAt))}</span>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(
                () => settingsApi.removeKey(),
                'Key removed.',
                'The key could not be removed.',
              )
            }
            className={`${GHOST_BUTTON} ml-auto text-danger`}
          >
            Remove key
          </button>
        </div>
      ) : (
        <p className="text-sm text-muted">
          Create a key at openrouter.ai/keys and paste it here. It is checked with OpenRouter,
          stored encrypted, and never shown again: only its last four characters are.
        </p>
      )}
      <form onSubmit={save} className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 basis-64">
          <FormField
            label={saved ? 'Replace with a new key' : 'Key'}
            type="password"
            name="openrouter-key"
            autoComplete="off"
            placeholder="sk-or-v1-…"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            error={status?.field}
          />
        </div>
        <button type="submit" disabled={busy || key.trim().length === 0} className={PRIMARY_BUTTON}>
          {busy ? 'Checking…' : 'Save key'}
        </button>
      </form>
      {status && !status.field && (
        <p
          role={status.ok ? 'status' : 'alert'}
          className={`text-sm ${status.ok ? 'text-success' : 'text-danger'}`}
        >
          {status.text}
        </p>
      )}
    </div>
  );
}

function DefaultModels({
  settings,
  onSaved,
}: {
  settings: UserSettings;
  onSaved: (settings: UserSettings) => void;
}) {
  const [member, setMember] = useState(settings.defaultModels.member);
  const [subAgent, setSubAgent] = useState(settings.defaultModels.subAgent);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty =
    member !== settings.defaultModels.member || subAgent !== settings.defaultModels.subAgent;

  const save = async () => {
    setBusy(true);
    setStatus(null);
    try {
      onSaved(await settingsApi.update({ defaultModels: { member, subAgent } }));
      setStatus({ ok: true, text: 'Default models saved.' });
    } catch (error) {
      setStatus({ ok: false, text: formErrors(error, 'The models could not be saved.').message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel flex flex-col gap-3 p-4" aria-labelledby="models-heading">
      <div>
        <h2 id="models-heading" className="font-display text-lg font-semibold text-ink">
          Default models
        </h2>
        <p className="text-sm text-muted">
          Used by your councils wherever the council, member or sub-agent does not pick a model
          itself. Prices are OpenRouter's, in US dollars per million tokens.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <ModelPicker
          id="default-member-model"
          label="Members"
          value={member}
          onChange={(v) => {
            setMember(v);
            setStatus(null);
          }}
          inheritLabel={`Server default (${settings.serverDefaults.member})`}
        />
        <ModelPicker
          id="default-subagent-model"
          label="Sub-agents"
          value={subAgent}
          onChange={(v) => {
            setSubAgent(v);
            setStatus(null);
          }}
          inheritLabel={`Server default (${settings.serverDefaults.subAgent})`}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!dirty || busy}
          onClick={() => void save()}
          className={PRIMARY_BUTTON}
        >
          {busy ? 'Saving…' : 'Save default models'}
        </button>
        {status && (
          <p
            role={status.ok ? 'status' : 'alert'}
            className={`text-sm ${status.ok ? 'text-success' : 'text-danger'}`}
          >
            {status.text}
          </p>
        )}
      </div>
    </section>
  );
}

function ChangePassword() {
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setStatus(null);
    setFields({});
    try {
      await authApi.changePassword({ currentPassword, newPassword });
      setCurrent('');
      setNew('');
      setStatus({ ok: true, text: 'Password changed. Your other devices are signed out.' });
    } catch (error) {
      const failure = formErrors(error, 'The password could not be changed.');
      setFields(failure.fields);
      setStatus({ ok: false, text: failure.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel flex flex-col gap-3 p-4" aria-labelledby="password-heading">
      <div>
        <h2 id="password-heading" className="font-display text-lg font-semibold text-ink">
          Password
        </h2>
        <p className="text-sm text-muted">
          Changing it keeps you signed in here and signs out every other device.
        </p>
      </div>
      <form onSubmit={(e) => void save(e)} className="grid gap-3 sm:grid-cols-2">
        <FormField
          label="Current password"
          type="password"
          name="current-password"
          autoComplete="current-password"
          required
          value={currentPassword}
          onChange={(e) => setCurrent(e.target.value)}
          error={fields.currentPassword}
        />
        <FormField
          label="New password"
          type="password"
          name="new-password"
          autoComplete="new-password"
          required
          minLength={PASSWORD_MIN_LENGTH}
          value={newPassword}
          onChange={(e) => setNew(e.target.value)}
          error={fields.newPassword}
          hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
        />
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button
            type="submit"
            disabled={busy || !currentPassword || !newPassword}
            className={PRIMARY_BUTTON}
          >
            {busy ? 'Changing…' : 'Change password'}
          </button>
          {status && (
            <p
              role={status.ok ? 'status' : 'alert'}
              className={`text-sm ${status.ok ? 'text-success' : 'text-danger'}`}
            >
              {status.text}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}
