export type EmbedTheme = 'auto' | 'light' | 'dark';
export type EmbedActions = 'run' | 'compile' | 'both';

export interface Source {
  code: string;
  filename?: string;
}

export interface EmbedOptions extends Source {
  editable?: boolean;
  lineNumbers?: boolean;
  actions?: EmbedActions;
  theme?: EmbedTheme;
  showOutput?: boolean;
}

export type ExecutionEvent =
  | { state: 'started' | 'cancelled'; action: 'run' | 'compile' }
  | {
      state: 'finished';
      action: 'run' | 'compile';
      outcome: 'success' | 'failed' | 'timeout';
    };

export interface ManagedEmbedOptions extends EmbedOptions {
  title?: string;
  height?: number;
  clipboard?: boolean;
  onExecution?: (event: ExecutionEvent) => void;
}

export interface EmbedInstance {
  readonly ready: Promise<void>;
  setSource(code: string, filename?: string): Promise<void>;
  setTheme(theme: EmbedTheme): Promise<void>;
  dispose(): void;
}

export function embed(
  target: string | HTMLElement,
  options: ManagedEmbedOptions,
): EmbedInstance;
export function embedURL(options: EmbedOptions): string;
export function open(source: Source): Promise<void>;
