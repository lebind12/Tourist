resource "azurerm_resource_group" "tourist" {
  name     = "${var.name_prefix}-rg"
  location = var.location
}

resource "azurerm_kubernetes_cluster" "tourist" {
  name                = "${var.name_prefix}-aks"
  location            = azurerm_resource_group.tourist.location
  resource_group_name = azurerm_resource_group.tourist.name
  dns_prefix          = var.name_prefix
  sku_tier            = "Free"
  kubernetes_version  = var.kubernetes_version

  depends_on = [azurerm_public_ip.ingress]

  default_node_pool {
    name                         = "system"
    vm_size                      = var.system_node_vm_size
    node_count                   = 1
    only_critical_addons_enabled = true
    temporary_name_for_rotation  = "systemtmp"
    os_sku                       = "AzureLinux"

    upgrade_settings {
      max_surge = "1"
    }
  }

  identity {
    type = "SystemAssigned"
  }

  network_profile {
    network_plugin      = "azure"
    network_plugin_mode = "overlay"
    network_data_plane  = "cilium"
    network_policy      = "cilium"
  }
}

resource "azurerm_kubernetes_cluster_node_pool" "services" {
  name                  = "services"
  kubernetes_cluster_id = azurerm_kubernetes_cluster.tourist.id
  vm_size               = var.service_node_vm_size
  mode                  = "User"
  auto_scaling_enabled  = true
  min_count             = var.service_node_min_count
  max_count             = var.service_node_max_count
  os_sku                = "AzureLinux"

  upgrade_settings {
    max_surge = "1"
  }

  node_labels = {
    "tourist.dev/pool" = "services"
  }
}

resource "azurerm_kubernetes_cluster_node_pool" "data" {
  name                  = "data"
  kubernetes_cluster_id = azurerm_kubernetes_cluster.tourist.id
  vm_size               = var.data_node_vm_size
  mode                  = "User"
  node_count            = 1
  os_sku                = "AzureLinux"
  node_taints           = ["tourist.dev/pool=data:NoSchedule"]

  upgrade_settings {
    max_surge = "1"
  }

  node_labels = {
    "tourist.dev/pool" = "data"
  }
}

resource "azurerm_public_ip" "ingress" {
  name                = "${var.name_prefix}-ingress"
  location            = azurerm_resource_group.tourist.location
  resource_group_name = azurerm_resource_group.tourist.name
  allocation_method   = "Static"
  sku                 = "Standard"
  domain_name_label   = var.name_prefix
}

resource "azurerm_role_assignment" "ingress" {
  scope                            = azurerm_resource_group.tourist.id
  role_definition_name             = "Network Contributor"
  principal_id                     = azurerm_kubernetes_cluster.tourist.identity[0].principal_id
  skip_service_principal_aad_check = true
}

module "loadtest" {
  count  = var.loadtest == null ? 0 : 1
  source = "./modules/loadtest"

  name                = "${var.name_prefix}-loadtest"
  location            = azurerm_resource_group.tourist.location
  resource_group_name = azurerm_resource_group.tourist.name
  vm_size             = var.loadtest.vm_size
  ssh_public_key      = var.loadtest.ssh_public_key
  ssh_source_cidr     = var.loadtest.ssh_source_cidr
}
