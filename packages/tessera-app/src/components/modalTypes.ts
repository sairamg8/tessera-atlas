export interface DialogConfig {
  title: string;
  message?: string;
  hasInput?: boolean;
  inputType?: "text" | "number";
  placeholder?: string;
  defaultValue?: string;
  inputMin?: number;
  inputMax?: number;
  autoFocusInput?: boolean;
  quickMinuteOptions?: number[];
  showTaskExtras?: boolean;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

export interface DialogResult {
  value: string;
  priority: import("@tessera/core").TaskPriority;
  minutes: number;
}
