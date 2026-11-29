output "resource_group_name" {
  value = azurerm_resource_group.tourist.name
}

output "cluster_name" {
  value = azurerm_kubernetes_cluster.tourist.name
}

output "ingress_ip_name" {
  value = azurerm_public_ip.ingress.name
}

output "ingress_ipv4" {
  value = azurerm_public_ip.ingress.ip_address
}

output "api_host" {
  value = azurerm_public_ip.ingress.fqdn
}

output "loadtest_ipv4" {
  value = one(module.loadtest[*].public_ipv4)
}
