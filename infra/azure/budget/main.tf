terraform {
  required_version = ">= 1.9, < 2.0"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.58.0"
    }
  }

  backend "azurerm" {}
}

provider "azurerm" {
  features {}
  subscription_id                 = var.subscription_id
  resource_provider_registrations = "none"
}

data "azurerm_subscription" "current" {}

import {
  for_each = var.adopt_existing_budget ? toset(["tourist-credit-guard"]) : toset([])
  to       = azurerm_consumption_budget_subscription.credit_guard
  id       = "${data.azurerm_subscription.current.id}/providers/Microsoft.Consumption/budgets/${each.key}"
}

resource "azurerm_consumption_budget_subscription" "credit_guard" {
  name            = "tourist-credit-guard"
  subscription_id = data.azurerm_subscription.current.id
  amount          = var.amount
  time_grain      = "Annually"

  time_period {
    start_date = var.start_date
    end_date   = var.end_date
  }

  dynamic "notification" {
    for_each = {
      actual_75    = { threshold = 75, type = "Actual" }
      actual_95    = { threshold = 95, type = "Actual" }
      forecast_100 = { threshold = 100, type = "Forecasted" }
    }

    content {
      operator       = "GreaterThanOrEqualTo"
      threshold      = notification.value.threshold
      threshold_type = notification.value.type
      contact_roles  = var.contact_roles
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}

output "budget_id" {
  value = azurerm_consumption_budget_subscription.credit_guard.id
}
