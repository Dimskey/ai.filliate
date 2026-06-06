export type TaskStatus = "Pending" | "Processing" | "Done" | "Error" | "Limit";

export interface TaskEvent {
  id: string;
  level: "info" | "warning" | "error";
  step?: string | null;
  message: string;
  createdAt: string;
}
