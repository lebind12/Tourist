variable "subscription_id" {
  description = "Azure subscription ID"
  type        = string
}

variable "location" {
  description = "Azure region for the cluster and load-test VM"
  type        = string
  default     = "koreacentral"
}

variable "name_prefix" {
  description = "Regionally unique prefix, also used as the public API DNS label"
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,22}[a-z0-9]$", var.name_prefix))
    error_message = "Use 3–24 lowercase letters, digits or hyphens, starting with a letter and ending with a letter or digit."
  }
}

variable "system_node_count" {
  description = "Dedicated AKS system pool size"
  type        = number
  default     = 1

  validation {
    condition     = contains([1, 2], var.system_node_count)
    error_message = "Use one or two system nodes within the regional vCPU quota."
  }
}

variable "kubernetes_version" {
  description = "AKS minor version; the platform selects its latest patch"
  type        = string
  default     = "1.35"
}

variable "system_node_vm_size" {
  description = "Non-burstable AKS system-pool SKU with at least four vCPUs"
  type        = string
  default     = "Standard_D4ls_v6"

  validation {
    condition     = !startswith(lower(var.system_node_vm_size), "standard_b")
    error_message = "AKS does not allow B-series VMs in the system pool."
  }
}

variable "service_node_vm_size" {
  description = "SKU for the autoscaled application pool"
  type        = string
  default     = "Standard_B2s_v2"
}

variable "service_node_min_count" {
  description = "Minimum application pool size"
  type        = number
  default     = 2

  validation {
    condition     = var.service_node_min_count >= 1 && floor(var.service_node_min_count) == var.service_node_min_count
    error_message = "Service pool minimum must be a positive integer."
  }
}

variable "service_node_max_count" {
  description = "Maximum application pool size"
  type        = number
  default     = 4

  validation {
    condition     = var.service_node_max_count >= var.service_node_min_count && var.service_node_max_count <= 4 && floor(var.service_node_max_count) == var.service_node_max_count
    error_message = "Service pool maximum must be an integer between its minimum and four."
  }
}

variable "data_node_vm_size" {
  description = "SKU for the dedicated Kafka node"
  type        = string
  default     = "Standard_B2s_v2"
}

variable "loadtest" {
  description = "Optional T13 load-test VM; null leaves the VM and its network disabled"
  type = object({
    vm_size         = optional(string, "Standard_B2s_v2")
    ssh_public_key  = string
    ssh_source_cidr = string
  })
  default = null

  validation {
    condition     = var.loadtest == null || try(cidrnetmask(var.loadtest.ssh_source_cidr) == "255.255.255.255", false)
    error_message = "Allow SSH from a single IPv4 address (/32)."
  }
}
