# Сеть: NetworkManager, hostname, DNS
{ ... }:
{
  networking.networkmanager.enable = true;

  # NetworkManager connectivity check — чинит иконку "?" после перелогина
  environment.etc."NetworkManager/conf.d/20-connectivity.conf".text = ''
    [connectivity]
    uri=http://nmcheck.gnome.org/check_network_status.txt
  '';

  networking.hostName = "nixos";
  networking.nameservers = [ "45.90.28.0" "1.1.1.1" ];

  # Не даём NetworkManager подставлять DHCP-DNS (192.168.0.1) первым в resolv.conf
  networking.networkmanager.dns = "none";

  # Не ждём сеть при загрузке
  systemd.services.NetworkManager-wait-online.enable = false;
}
