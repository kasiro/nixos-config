{ pkgs, ... }: {
  users.users.nixarchy = {
    isNormalUser = true;
    description = "Nixarchy (Omarchy) User";
    extraGroups = [ "networkmanager" "wheel" "video" "audio" ];
    initialPassword = "123";
  };
}
