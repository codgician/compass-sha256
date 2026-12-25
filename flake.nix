{
  description = "Goals, principles, facts, decisions and specs that coding agents read, update and check";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
      manifest = builtins.fromJSON (builtins.readFile ./plugin/.claude-plugin/plugin.json);
    in
    {
      # bin/compass runs the CLI. share/compass is the agent plugin, with Node.js built in.
      packages = forAllSystems (pkgs: {
        default = pkgs.stdenvNoCC.mkDerivation {
          pname = manifest.name;
          inherit (manifest) version;
          src = ./plugin;

          dontConfigure = true;
          dontBuild = true;

          installPhase = ''
            runHook preInstall

            mkdir -p "$out/bin" "$out/share"
            cp -r . "$out/share/compass"
            substituteInPlace "$out/share/compass/bin/compass" \
              --replace-fail 'node=node' 'node=${pkgs.lib.getExe pkgs.nodejs_24}'
            ln -s ../share/compass/bin/compass "$out/bin/compass"

            runHook postInstall
          '';

          meta = {
            inherit (manifest) description homepage;
            license = pkgs.lib.licenses.mit;
            mainProgram = "compass";
          };
        };
      });

      checks = forAllSystems (pkgs: {
        package = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
        tests =
          pkgs.runCommand "compass-tests"
            {
              nativeBuildInputs = [
                pkgs.gitMinimal
                pkgs.nodejs_24
              ];
            }
            ''
              cp -r ${self} source
              chmod -R u+w source
              cd source
              patchShebangs plugin/bin
              npm test
              touch "$out"
            '';
      });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell { packages = [ pkgs.nodejs_24 ]; };
      });
    };
}
