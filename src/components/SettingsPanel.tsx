import type { ChangeEvent, FormEvent } from "react";
import {
  AI_PROVIDER_OPTIONS,
  type AIProviderSettings,
} from "../settings/ai";

type Props = {
  isSaving: boolean;
  onReset: () => void;
  onSave: (event: FormEvent<HTMLFormElement>) => void;
  settings: AIProviderSettings;
  onUpdate: (key: keyof AIProviderSettings) => (
    event: ChangeEvent<HTMLInputElement | HTMLSelectElement>
  ) => void;
};

export function SettingsPanel({
  isSaving,
  onReset,
  onSave,
  settings,
  onUpdate,
}: Props) {
  return (
    <form className="settings-form" onSubmit={onSave}>
      <div className="flex flex-col gap-2 text-left">
        <h1 className="text-2xl font-bold">AI Provider Settings</h1>
        <p className="text-sm opacity-70">
          These values are stored locally inside the extension.
        </p>
      </div>

      <fieldset className="form-control">
        <legend className="label-text">Provider</legend>
        <div className="endpoint-grid">
          {AI_PROVIDER_OPTIONS.map((option) => {
            const isSelected = settings.provider === option.provider;

            return (
              <label
                key={option.provider}
                className={`endpoint-option ${
                  isSelected ? "endpoint-option--active" : ""
                }`}
              >
                <input
                  type="radio"
                  name="provider"
                  value={option.provider}
                  checked={isSelected}
                  onChange={onUpdate("provider")}
                />
                <span className="endpoint-option__content">
                  <span className="endpoint-option__title">{option.label}</span>
                  <span className="endpoint-option__description">
                    {option.description}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <label className="form-control">
        <span className="label-text">Model</span>
        <input
          type="text"
          className="input input-bordered"
          value={settings.model}
          onChange={onUpdate("model")}
          placeholder="gpt-4o-mini"
        />
      </label>

      <label className="form-control">
        <span className="label-text">API key</span>
        <input
          type="password"
          className="input input-bordered"
          value={settings.apiKey}
          onChange={onUpdate("apiKey")}
          placeholder="Provider API key"
        />
      </label>

      <div className="flex flex-wrap justify-center gap-3">
        <button className="btn btn-outline" type="button" onClick={onReset}>
          Reset
        </button>
        <button className="btn btn-primary" type="submit" disabled={isSaving}>
          {isSaving ? "Saving..." : "Save settings"}
        </button>
      </div>
    </form>
  );
}
