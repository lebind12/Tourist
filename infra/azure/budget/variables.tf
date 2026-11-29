variable "subscription_id" {
  description = "Azure subscription ID"
  type        = string
}

variable "adopt_existing_budget" {
  description = "Import the existing budget; disable only for a new subscription without it"
  type        = bool
  default     = true
}

variable "amount" {
  description = "Alert amount in the subscription billing currency"
  type        = number

  validation {
    condition     = var.amount > 0
    error_message = "The budget alert amount must be positive."
  }
}

variable "start_date" {
  description = "Annual budget start, in RFC3339 UTC"
  type        = string
}

variable "end_date" {
  description = "Annual budget end, in RFC3339 UTC"
  type        = string
}

variable "contact_roles" {
  description = "Azure subscription roles that receive alerts"
  type        = list(string)
  default     = ["Owner"]
}
