terraform {
  required_providers {
    azurerm = {
      source = "hashicorp/azurerm"
    }
  }
}

resource "azurerm_virtual_network" "loadtest" {
  name                = var.name
  resource_group_name = var.resource_group_name
  location            = var.location
  address_space       = ["10.40.0.0/24"]
}

resource "azurerm_subnet" "loadtest" {
  name                 = "loadtest"
  resource_group_name  = var.resource_group_name
  virtual_network_name = azurerm_virtual_network.loadtest.name
  address_prefixes     = ["10.40.0.0/27"]
}

resource "azurerm_public_ip" "loadtest" {
  name                = var.name
  resource_group_name = var.resource_group_name
  location            = var.location
  allocation_method   = "Static"
  sku                 = "Standard"
}

resource "azurerm_network_security_group" "loadtest" {
  name                = var.name
  resource_group_name = var.resource_group_name
  location            = var.location

  security_rule {
    name                       = "ssh-from-operator"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_port_range          = "*"
    destination_port_range     = "22"
    source_address_prefix      = var.ssh_source_cidr
    destination_address_prefix = "*"
  }
}

resource "azurerm_network_interface" "loadtest" {
  name                = var.name
  resource_group_name = var.resource_group_name
  location            = var.location

  ip_configuration {
    name                          = "public"
    subnet_id                     = azurerm_subnet.loadtest.id
    private_ip_address_allocation = "Dynamic"
    public_ip_address_id          = azurerm_public_ip.loadtest.id
  }
}

resource "azurerm_network_interface_security_group_association" "loadtest" {
  network_interface_id      = azurerm_network_interface.loadtest.id
  network_security_group_id = azurerm_network_security_group.loadtest.id
}

resource "azurerm_linux_virtual_machine" "loadtest" {
  name                            = var.name
  resource_group_name             = var.resource_group_name
  location                        = var.location
  size                            = var.vm_size
  admin_username                  = "tourist"
  disable_password_authentication = true
  network_interface_ids           = [azurerm_network_interface.loadtest.id]

  admin_ssh_key {
    username   = "tourist"
    public_key = var.ssh_public_key
  }

  os_disk {
    caching              = "ReadWrite"
    storage_account_type = "Standard_LRS"
  }

  source_image_reference {
    publisher = "Canonical"
    offer     = "ubuntu-24_04-lts"
    sku       = "server"
    version   = "24.04.202611170"
  }

  depends_on = [azurerm_network_interface_security_group_association.loadtest]
}

output "public_ipv4" {
  value = azurerm_public_ip.loadtest.ip_address
}
