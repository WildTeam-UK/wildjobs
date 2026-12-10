import type { DatabaseWithSources } from "./source-database.types";
import type { Json } from "./supabase/database.types";

export type JobUrlSubmission = {
  id: number;
  url: string;
  url_key: string;
  organisation: string;
  email: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  status: "received" | "checking" | "ready" | "needs_review" | "approved" | "declined";
  source_id: number | null;
  issue: string | null;
  check_result?: Json | null;
  check_attempts?: number;
  next_check_at?: string;
  lease_token: string | null;
  lease_until: string | null;
  rate_key: string | null;
  subscribe: boolean;
  consent_version: string | null;
  consent_at: string | null;
  brevo_status: "not_requested" | "pending" | "synced" | "suppressed";
  brevo_attempts: number;
  brevo_next_at: string;
  brevo_error: string | null;
};
export type DatabaseWithSubmissions = Omit<DatabaseWithSources, "public"> & {
  public: Omit<DatabaseWithSources["public"], "Tables" | "Functions"> & {
    Tables: DatabaseWithSources["public"]["Tables"] & {
      job_url_submissions: {
        Row: JobUrlSubmission;
        Insert: never;
        Update: Partial<JobUrlSubmission>;
        Relationships: [];
      };
    };
    Functions: DatabaseWithSources["public"]["Functions"] & {
      receive_job_url_submission: {
        Args: {
          p_url: string;
          p_url_key: string;
          p_organisation: string;
          p_email: string;
          p_rate_key: string;
          p_subscribe: boolean;
        };
        Returns: number;
      };
      claim_job_url_submission: { Args: { p_id?: number }; Returns: Json };
      attach_job_url_submission: {
        Args: { p_id: number; p_token: string; p_preview: Json; p_configuration: Json; p_source_id?: number };
        Returns: number;
      };
      accept_checked_job_submission: {
        Args: {
          p_id: number;
          p_source_id: number;
          p_revision: number;
          p_checked_at: string;
          p_new_source: boolean;
        };
        Returns: boolean;
      };
      review_job_url_submission: {
        Args: { p_id: number; p_action: string; p_actor: string; p_reviewed?: boolean };
        Returns: number;
      };
      claim_job_submission_subscription: { Args: never; Returns: Json };
      finish_job_submission_subscription: {
        Args: { p_id: number; p_attempt: number; p_status: string; p_error?: string };
        Returns: boolean;
      };
      retain_job_url_submissions: { Args: never; Returns: undefined };
    };
  };
};
