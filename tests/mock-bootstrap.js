(() => {
      const params = new URLSearchParams(window.location.search);
      const state = ["registration", "draft", "final", "archived"].includes(params.get("state"))
        ? params.get("state")
        : "draft";
      const admin = params.get("admin") === "1";
      const noLeague = params.get("noleague") === "1";
      const isRegistration = state === "registration";
      const isFinal = state === "final" || state === "archived";
      const isDraft = state === "draft";

      window.DRAFT_CONFIG = {
        supabaseUrl: "https://fake.supabase.co",
        supabaseAnonKey: "fake-anon-key-123456789012345678901234567890",
      };

      const sessionUser = {
        id: "22222222-2222-4222-8222-222222222222",
        aud: "authenticated",
        role: "authenticated",
        email: "admin@test.local",
        app_metadata: { provider: "email" },
        user_metadata: {},
        created_at: new Date().toISOString(),
      };
      const session = {
        access_token: "fake.jwt.token",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: "fake-refresh",
        user: sessionUser,
      };
      if (admin) {
        window.localStorage.setItem("sb-fake-auth-token", JSON.stringify(session));
      } else {
        window.localStorage.removeItem("sb-fake-auth-token");
      }

      class FakeWebSocket {
        constructor() {
          this.readyState = 0;
          this.binaryType = "arraybuffer";
        }
        addEventListener() {}
        removeEventListener() {}
        send() {}
        close() {}
      }
      window.WebSocket = FakeWebSocket;

      const leagueId = "11111111-1111-4111-8111-111111111111";
      const names = [
        "Marta", "Diego", "Lucía", "Bruno", "Alba", "Iker",
        "Nora", "Hugo", "Sara", "Leo", "Irene", "Pau",
      ];
      const colors = [
        "#e04455", "#5ed7e7", "#f2b544", "#8fd06b", "#c58cf0", "#f08a5d",
        "#64a8f0", "#f07fb0", "#b8d24a", "#7ad9b0", "#e8d45c", "#9c9cf0",
      ];

      let catalog = null;
      let participants = [];
      let order = [];
      let picks = [];
      let entries = [];
      let masterEntries = [];
      let entryHistory = [];
      let history = [];
      let cancelled = false;
      let leagueName = "Liga de los Martes";
      const leagueSettings = { budget: 100, min_spend: null, max_participants: 31 };

      const rpcResults = {};

      function snake(ids, rounds) {
        const slots = [];
        let pick = 1;
        for (let round = 1; round <= rounds; round += 1) {
          const sequence = round % 2 === 1 ? ids : [...ids].reverse();
          for (const participantId of sequence) {
            slots.push({ pick_number: pick, round, participant_id: participantId });
            pick += 1;
          }
        }
        return slots;
      }

      function build() {
        participants = names.slice(0, isDraft ? 12 : 8).map((name, index) => ({
          id: `p0000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
          league_id: leagueId,
          name,
          name_key: name.toLowerCase(),
          color: colors[index],
          penalty_picks: 0,
          created_at: new Date(Date.now() - (index + 1) * 3600000).toISOString(),
        }));

        masterEntries = catalog.entries.map((entry) => ({
          id: entry.id,
          name: entry.name,
          entry_order: entry.order,
          price: entry.price,
          types: entry.types,
          type_sets: entry.typeSets || null,
          is_mega: entry.isMega,
          base_species: entry.baseSpecies,
          aliases: entry.aliases,
          sprite: entry.sprite,
          sprite_approximate: entry.spriteApproximate,
          retired_at: null,
          created_at: new Date(Date.now() - 86400000).toISOString(),
          updated_at: new Date(Date.now() - 86400000).toISOString(),
        }));
        const retiredSample = masterEntries.find((entry) => entry.id === "magikarp");
        if (retiredSample) {
          retiredSample.retired_at = new Date(Date.now() - 43200000).toISOString();
          retiredSample.updated_at = retiredSample.retired_at;
        }

        entries = masterEntries.map((entry) => ({
          id: `e0000000-0000-4000-8000-${String(entry.entry_order).padStart(12, "0")}`,
          league_id: leagueId,
          entry_id: entry.id,
          name: entry.name,
          entry_order: entry.entry_order,
          price: entry.price,
          types: entry.types,
          type_sets: entry.type_sets,
          is_mega: entry.is_mega,
          base_species: entry.base_species,
          aliases: entry.aliases,
          sprite: entry.sprite,
          sprite_approximate: entry.sprite_approximate,
        }));

        // La copia conserva Mew en el 296 aunque la maestra ya tenga Meowth.
        // Cubre la ficha de una entrada que solo existe en la liga.
        const meowthCopy = entries.find((entry) => entry.entry_id === "meowth");
        if (meowthCopy) {
          Object.assign(meowthCopy, {
            entry_id: "mew",
            name: "Mew",
            types: ["Psychic"],
            base_species: "Mew",
            sprite: "assets/sprites/mew.png",
          });
        }

        entryHistory = [
          {
            id: 2,
            entry_id: "magikarp",
            action: "retired",
            summary: "Entrada retirada: Magikarp",
            detail: { name: "Magikarp", price: 1 },
            created_at: new Date(Date.now() - 43200000).toISOString(),
          },
          {
            id: 1,
            entry_id: "meowth",
            action: "created",
            summary: "Entrada creada: Meowth",
            detail: { name: "Meowth", price: 1 },
            created_at: new Date(Date.now() - 86400000).toISOString(),
          },
        ];

        order = isRegistration ? [] : snake(participants.map((p) => p.id), 10);

        const pickCount = isFinal
          ? participants.length * 10
          : isDraft
            ? participants.length * 4
            : 0;

        picks = [];
        if (pickCount) {
          let pool;
          if (isFinal) {
            pool = entries
              .filter((entry) => entry.price >= 6 && entry.price <= 12)
              .sort((a, b) => a.price - b.price)
              .slice(0, pickCount);
          } else {
            pool = entries
              .filter((entry) => entry.price >= 6 && entry.price <= 16)
              .slice(0, pickCount);
          }
          for (let i = 0; i < pickCount; i += 1) {
            const slot = order[i];
            const entry = pool[i];
            if (!slot || !entry) break;
            picks.push({
              id: `k0000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
              league_id: leagueId,
              league_entry_id: entry.id,
              participant_id: slot.participant_id,
              pick_number: slot.pick_number,
              round: slot.round,
              kind: "normal",
              price: entry.price,
              created_by: "participant",
              request_id: null,
              created_at: new Date(Date.now() - (pickCount - i) * 240000).toISOString(),
            });
          }
        }

        if (params.get("me") === "1" && participants[0]) {
          window.localStorage.setItem("dnd:identity:v1", JSON.stringify({
            leagueId,
            participantId: participants[0].id,
            name: participants[0].name,
            secret: "mock-secret",
          }));
        }

        history = [
          {
            id: 3,
            league_id: leagueId,
            kind: "pick",
            text: `${participants.at(-1)?.name || "Alguien"} eligió a ${entries[7]?.name || "un Pokémon"}`,
            detail: "12 pts · pick 48 · ronda 4",
            created_at: new Date(Date.now() - 420000).toISOString(),
          },
          {
            id: 2,
            league_id: leagueId,
            kind: "name",
            text: "Nora se apuntó",
            detail: "Inscripción abierta",
            created_at: new Date(Date.now() - 7200000).toISOString(),
          },
          {
            id: 1,
            league_id: leagueId,
            kind: "league",
            text: "Liga creada",
            detail: "Liga de los Martes · 2026",
            created_at: new Date(Date.now() - 86400000).toISOString(),
          },
        ];
      }

      function leagueRow() {
        return {
          id: leagueId,
          name: leagueName,
          season: "2026 · Temporada 1",
          status: state,
          phase: "normal",
          paused: false,
          rounds: 10,
          budget: leagueSettings.budget,
          min_spend: leagueSettings.min_spend,
          max_participants: leagueSettings.max_participants,
          data_version: "2026-12-05",
          current_pick_number: isDraft ? picks.length + 1 : 1,
          created_at: new Date(Date.now() - 86400000).toISOString(),
          started_at: isRegistration ? null : new Date(Date.now() - 86400000).toISOString(),
          finished_at: isFinal ? new Date().toISOString() : null,
          archived_at: state === "archived" ? new Date().toISOString() : null,
        };
      }

      function bodyOf(init) {
        try {
          return typeof init.body === "string" ? JSON.parse(init.body) : {};
        } catch (error) {
          return {};
        }
      }

      function normalizeMin(value) {
        if (value === null || value === undefined) return null;
        const number = Number(value);
        return Number.isInteger(number) && number > 0 ? number : null;
      }

      function recommendedMax(budget, minSpend, rounds) {
        if (!Number.isInteger(budget) || budget <= 0 || !Number.isInteger(rounds) || rounds <= 0) return 0;
        if (minSpend !== null && (!Number.isInteger(minSpend) || minSpend < 0 || minSpend > budget)) return 0;
        const prices = masterEntries
          .filter((entry) => !entry.retired_at)
          .map((entry) => entry.price)
          .sort((a, b) => a - b);
        const max = Math.min(100, Math.floor(prices.length / rounds));
        if (max < 1) return 0;
        const descending = [...prices].reverse();
        for (let p = max; p >= 1; p -= 1) {
          const needed = p * rounds;
          const cheapest = prices.slice(0, needed).reduce((sum, price) => sum + price, 0);
          const priciest = descending.slice(0, needed).reduce((sum, price) => sum + price, 0);
          if (cheapest <= p * budget && (minSpend === null || priciest >= p * minSpend)) return p;
        }
        return 0;
      }

      function settingsError(message) {
        return { __error: { status: 400, message } };
      }

      function masterById(id) {
        return masterEntries.find((entry) => entry.id === id) || null;
      }

      function copyByEntryId(id) {
        return entries.find((entry) => entry.entry_id === id) || null;
      }

      function slugify(value) {
        const base = String(value || "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "");
        return base || "entrada";
      }

      function nextEntryId(name) {
        const base = slugify(name);
        let id = base;
        let suffix = 1;
        while (masterById(id)) {
          suffix += 1;
          id = `${base}-${suffix}`;
        }
        return id;
      }

      function logEntry(entryId, action, summary, detail) {
        entryHistory.unshift({
          id: (entryHistory[0]?.id || 0) + 1,
          entry_id: entryId,
          action,
          summary,
          detail: detail || null,
          created_at: new Date().toISOString(),
        });
      }

      function masterNameTaken(name, excludeId = null) {
        const key = String(name).trim().toLowerCase();
        return masterEntries.some((entry) => !entry.retired_at
          && entry.id !== excludeId
          && (entry.name.toLowerCase() === key
            || (entry.aliases || []).some((alias) => alias.toLowerCase() === key)));
      }

      function masterFieldsFromBody(body) {
        return {
          name: String(body.p_name || "").trim(),
          price: Number(body.p_price),
          types: Array.isArray(body.p_types) ? body.p_types : [],
          is_mega: Boolean(body.p_is_mega),
          base_species: String(body.p_base_species || "").trim(),
          sprite: body.p_sprite ? String(body.p_sprite) : null,
          sprite_approximate: Boolean(body.p_sprite_approximate),
        };
      }

      function validateMasterFields(fields, maxPrice) {
        if (!fields.name || fields.name.length > 100) {
          return "El nombre debe tener entre 1 y 100 caracteres.";
        }
        if (!Number.isInteger(fields.price) || fields.price < 1 || fields.price > maxPrice) {
          return `El precio debe estar entre 1 y ${maxPrice}.`;
        }
        if (fields.types.length < 1 || fields.types.length > 2) {
          return "Cada entrada debe tener uno o dos tipos.";
        }
        if (new Set(fields.types).size !== fields.types.length) {
          return "No se puede repetir un tipo.";
        }
        if (fields.is_mega && !fields.base_species) {
          return "Una Mega necesita una especie base.";
        }
        if (fields.sprite && !/^(https?:\/\/|\/|assets\/)/i.test(fields.sprite)) {
          return "El sprite debe ser una URL http(s) o una ruta relativa.";
        }
        return null;
      }

      function copyFieldsFromMaster(master, copyOrder) {
        return {
          id: crypto.randomUUID(),
          league_id: leagueId,
          entry_id: master.id,
          name: master.name,
          entry_order: copyOrder,
          price: master.price,
          types: [...master.types],
          type_sets: master.type_sets,
          is_mega: master.is_mega,
          base_species: master.base_species,
          aliases: [...(master.aliases || [])],
          sprite: master.sprite,
          sprite_approximate: master.sprite_approximate,
        };
      }

      function responseFor(url, init) {
        const accept = String(init?.headers?.Accept || init?.headers?.accept || "");
        const objectMode = accept.includes("vnd.pgrst.object+json");
        const path = url.pathname.replace(/^\/rest\/v1\//, "");

        if (path === "rpc/inspect_invite") {
          return { valid: true, league_id: leagueId, league_name: leagueName, status: state, participants: participants.length, max_participants: leagueSettings.max_participants, min_participants: 8 };
        }
        if (path === "rpc/recommended_max_participants") {
          const body = bodyOf(init);
          const budget = Number(body.p_budget);
          const rounds = Number(body.p_rounds) || 10;
          const min = normalizeMin(body.p_min_spend);
          return recommendedMax(budget, min, rounds);
        }
        if (path === "rpc/admin_create_entry") {
          const body = bodyOf(init);
          const fields = masterFieldsFromBody(body);
          const leagueIdBody = body.p_league_id || null;
          const maxPrice = leagueIdBody ? leagueSettings.budget : 999;
          const error = validateMasterFields(fields, maxPrice);
          if (error) return settingsError(error);
          if (masterNameTaken(fields.name)) {
            return settingsError("Ya hay una entrada activa con ese nombre o alias.");
          }
          if (leagueIdBody && state !== "registration") {
            return settingsError("La lista de la liga solo se puede editar durante la inscripción.");
          }
          const now = new Date().toISOString();
          const master = {
            id: nextEntryId(fields.name),
            name: fields.name,
            entry_order: masterEntries.reduce((max, entry) => Math.max(max, entry.entry_order), 0) + 1,
            price: fields.price,
            types: fields.types,
            type_sets: null,
            is_mega: fields.is_mega,
            base_species: fields.base_species || fields.name,
            aliases: [],
            sprite: fields.sprite,
            sprite_approximate: fields.sprite_approximate,
            retired_at: null,
            created_at: now,
            updated_at: now,
          };
          masterEntries.push(master);
          logEntry(master.id, "created", `Entrada creada: ${master.name}`, { name: master.name, price: master.price });
          let copy = null;
          if (leagueIdBody) {
            copy = copyFieldsFromMaster(
              master,
              entries.reduce((max, entry) => Math.max(max, entry.entry_order), 0) + 1
            );
            entries.push(copy);
            history.unshift({
              id: (history[0]?.id || 0) + 1,
              league_id: leagueId,
              kind: "entry",
              text: `Se añadió ${master.name} a la lista de la liga`,
              detail: "Desde la lista maestra",
              created_at: now,
            });
          }
          return { entry: master, league_entry: copy };
        }
        if (path === "rpc/admin_update_entry") {
          const body = bodyOf(init);
          const master = masterById(body.p_entry_id);
          if (!master) return settingsError("La entrada no existe.");
          const fields = masterFieldsFromBody(body);
          const error = validateMasterFields(fields, 999);
          if (error) return settingsError(error);
          if (!master.retired_at && masterNameTaken(fields.name, master.id)) {
            return settingsError("Ya hay una entrada activa con ese nombre o alias.");
          }
          let aliases = [...(master.aliases || [])];
          if (fields.name.toLowerCase() !== master.name.toLowerCase()) {
            const oldKey = master.name.toLowerCase();
            aliases = aliases.filter((alias) => alias.toLowerCase() !== fields.name.toLowerCase());
            if (!aliases.some((alias) => alias.toLowerCase() === oldKey)) aliases.push(master.name);
          }
          Object.assign(master, fields, {
            aliases,
            base_species: fields.base_species || fields.name,
            updated_at: new Date().toISOString(),
          });
          logEntry(master.id, "updated", `Entrada actualizada: ${master.name}`, {
            name: master.name,
            price: master.price,
            types: master.types,
          });
          return { entry: master };
        }
        if (path === "rpc/admin_retire_entry") {
          const body = bodyOf(init);
          const master = masterById(body.p_entry_id);
          if (!master) return settingsError("La entrada no existe.");
          if (master.retired_at) return settingsError("La entrada ya está retirada.");
          master.retired_at = new Date().toISOString();
          master.updated_at = master.retired_at;
          logEntry(master.id, "retired", `Entrada retirada: ${master.name}`, { name: master.name });
          return { entry: master };
        }
        if (path === "rpc/admin_restore_entry") {
          const body = bodyOf(init);
          const master = masterById(body.p_entry_id);
          if (!master) return settingsError("La entrada no existe.");
          if (!master.retired_at) return settingsError("La entrada no está retirada.");
          if (masterNameTaken(master.name, master.id)) {
            return settingsError("Ya hay una entrada activa con ese nombre o alias.");
          }
          master.retired_at = null;
          master.updated_at = new Date().toISOString();
          logEntry(master.id, "restored", `Entrada restaurada: ${master.name}`, { name: master.name });
          return { entry: master };
        }
        if (path === "rpc/admin_add_league_entry") {
          if (state !== "registration") {
            return settingsError("La lista de la liga solo se puede editar durante la inscripción.");
          }
          const body = bodyOf(init);
          const master = masterById(body.p_entry_id);
          if (!master) return settingsError("La entrada no existe en la lista maestra.");
          if (master.retired_at) return settingsError("La entrada está retirada de la lista maestra.");
          if (copyByEntryId(master.id)) return settingsError("Esa entrada ya está en la liga.");
          if (master.price > leagueSettings.budget) {
            return settingsError(`El precio de la entrada (${master.price}) supera el presupuesto de la liga (${leagueSettings.budget}).`);
          }
          const copy = copyFieldsFromMaster(
            master,
            entries.reduce((max, entry) => Math.max(max, entry.entry_order), 0) + 1
          );
          entries.push(copy);
          history.unshift({
            id: (history[0]?.id || 0) + 1,
            league_id: leagueId,
            kind: "entry",
            text: `Se añadió ${master.name} a la lista de la liga`,
            detail: "Desde la lista maestra",
            created_at: new Date().toISOString(),
          });
          return { league_entry: copy };
        }
        if (path === "rpc/admin_update_league_entry") {
          if (state !== "registration") {
            return settingsError("La lista de la liga solo se puede editar durante la inscripción.");
          }
          const body = bodyOf(init);
          const copy = copyByEntryId(body.p_entry_id);
          if (!copy) return settingsError("La entrada no está en esta liga.");
          const saveToMaster = Boolean(body.p_save_to_master);
          const maxPrice = saveToMaster ? Math.min(leagueSettings.budget, 999) : leagueSettings.budget;
          const fields = masterFieldsFromBody(body);
          const error = validateMasterFields(fields, maxPrice);
          if (error) return settingsError(error);
          const master = masterById(body.p_entry_id);
          if (saveToMaster) {
            if (!master) return settingsError("La entrada ya no está en la lista maestra.");
            if (master.retired_at) {
              return settingsError("La entrada está retirada de la lista maestra. Restáurala antes de guardar en ambas.");
            }
            if (masterNameTaken(fields.name, master.id)) {
              return settingsError("Ya hay una entrada activa con ese nombre o alias.");
            }
            let masterAliases = [...(master.aliases || [])];
            if (fields.name.toLowerCase() !== master.name.toLowerCase()) {
              const oldKey = master.name.toLowerCase();
              masterAliases = masterAliases.filter((alias) => alias.toLowerCase() !== fields.name.toLowerCase());
              if (!masterAliases.some((alias) => alias.toLowerCase() === oldKey)) masterAliases.push(master.name);
            }
            Object.assign(master, fields, {
              aliases: masterAliases,
              base_species: fields.base_species || fields.name,
              updated_at: new Date().toISOString(),
            });
            copy.aliases = [...masterAliases];
            logEntry(master.id, "updated", `Entrada actualizada: ${master.name}`, {
              name: master.name,
              price: master.price,
              types: master.types,
            });
          }
          let copyAliases = [...(copy.aliases || [])];
          if (!saveToMaster && fields.name.toLowerCase() !== copy.name.toLowerCase()) {
            const oldKey = copy.name.toLowerCase();
            copyAliases = copyAliases.filter((alias) => alias.toLowerCase() !== fields.name.toLowerCase());
            if (!copyAliases.some((alias) => alias.toLowerCase() === oldKey)) copyAliases.push(copy.name);
          }
          if (saveToMaster) copyAliases = [...(master.aliases || [])];
          Object.assign(copy, fields, {
            aliases: copyAliases,
            base_species: fields.base_species || fields.name,
          });
          history.unshift({
            id: (history[0]?.id || 0) + 1,
            league_id: leagueId,
            kind: "entry",
            text: `Se actualizó ${copy.name} ${saveToMaster ? "en la liga y en la maestra" : "en la liga"}`,
            detail: `Precio ${copy.price} pts`,
            created_at: new Date().toISOString(),
          });
          return { league_entry: copy, entry: saveToMaster ? master : null };
        }
        if (path === "rpc/admin_remove_league_entry") {
          if (state !== "registration") {
            return settingsError("La lista de la liga solo se puede editar durante la inscripción.");
          }
          const body = bodyOf(init);
          const index = entries.findIndex((entry) => entry.entry_id === body.p_entry_id);
          if (index < 0) return settingsError("La entrada no está en esta liga.");
          if (picks.some((pick) => pick.league_entry_id === entries[index].id)) {
            return settingsError("No se puede quitar una entrada que ya tiene picks.");
          }
          const [removed] = entries.splice(index, 1);
          history.unshift({
            id: (history[0]?.id || 0) + 1,
            league_id: leagueId,
            kind: "entry",
            text: `Se quitó ${removed.name} de la lista de la liga`,
            detail: "Solo de la liga",
            created_at: new Date().toISOString(),
          });
          return { removed: true, entry_id: body.p_entry_id };
        }
        if (path === "rpc/admin_update_league_settings") {
          if (state !== "registration") {
            return settingsError("Los ajustes solo se pueden cambiar durante la inscripción.");
          }
          const body = bodyOf(init);
          const budget = body.p_budget === null || body.p_budget === undefined ? leagueSettings.budget : Number(body.p_budget);
          if (!Number.isInteger(budget) || budget <= 0) {
            return settingsError("El presupuesto debe ser mayor que 0.");
          }
          const min = normalizeMin(body.p_min_spend);
          if (min !== null && min > budget) {
            return settingsError(`El mínimo debe estar entre 0 y el presupuesto (${budget}).`);
          }
          const max = body.p_max_participants === null || body.p_max_participants === undefined
            ? leagueSettings.max_participants
            : Number(body.p_max_participants);
          if (!Number.isInteger(max) || max < 8 || max > 100) {
            return settingsError("El máximo de participantes debe estar entre 8 y 100.");
          }
          if (max < participants.length) {
            return settingsError(`El máximo no puede ser menor que los participantes actuales (${participants.length}).`);
          }
          const recommended = recommendedMax(budget, min, 10);
          if (participants.length > recommended) {
            return settingsError(`Con ${participants.length} participantes, la lista y el presupuesto actuales no dan capacidad (máximo recomendado: ${recommended}). Ajusta el presupuesto o la lista antes de continuar.`);
          }
          leagueSettings.budget = budget;
          leagueSettings.min_spend = min;
          leagueSettings.max_participants = max;
          return { league: leagueRow(), recommended_max_participants: recommended };
        }
        if (path === "rpc/admin_update_league") {
          if (state !== "registration" || cancelled) {
            return settingsError("Los ajustes solo se pueden cambiar durante la inscripción.");
          }
          const body = bodyOf(init);
          const name = String(body.p_name || "").trim();
          if (!name || name.length > 100) {
            return settingsError("La liga necesita un nombre de 1 a 100 caracteres.");
          }
          const budget = body.p_budget === null || body.p_budget === undefined ? leagueSettings.budget : Number(body.p_budget);
          if (!Number.isInteger(budget) || budget <= 0) {
            return settingsError("El presupuesto debe ser mayor que 0.");
          }
          const min = normalizeMin(body.p_min_spend);
          if (min !== null && min > budget) {
            return settingsError(`El mínimo debe estar entre 0 y el presupuesto (${budget}).`);
          }
          const max = body.p_max_participants === null || body.p_max_participants === undefined
            ? leagueSettings.max_participants
            : Number(body.p_max_participants);
          if (!Number.isInteger(max) || max < 8 || max > 100) {
            return settingsError("El máximo de participantes debe estar entre 8 y 100.");
          }
          if (max < participants.length) {
            return settingsError(`El máximo no puede ser menor que los participantes actuales (${participants.length}).`);
          }
          const recommended = recommendedMax(budget, min, 10);
          if (participants.length > recommended) {
            return settingsError(`Con ${participants.length} participantes, la lista y el presupuesto actuales no dan capacidad (máximo recomendado: ${recommended}). Ajusta el presupuesto o la lista antes de continuar.`);
          }
          leagueName = name;
          leagueSettings.budget = budget;
          leagueSettings.min_spend = min;
          leagueSettings.max_participants = max;
          history.unshift({
            id: (history[0]?.id || 0) + 1,
            league_id: leagueId,
            kind: "league",
            text: "Liga actualizada",
            detail: "Nombre y ajustes",
            created_at: new Date().toISOString(),
          });
          return { league: leagueRow(), recommended_max_participants: recommended };
        }
        if (path === "rpc/admin_cancel_league") {
          if (state !== "registration" || cancelled) {
            return settingsError("Solo se cancela una liga en inscripción. En draft o final usa Reiniciar torneo o Archivar.");
          }
          const body = bodyOf(init);
          if (body.p_confirmation !== "CANCELAR") {
            return settingsError("Escribe CANCELAR para confirmar.");
          }
          const cancelledParticipants = participants.length;
          const cancelledPicks = picks.length;
          cancelled = true;
          history.unshift({
            id: (history[0]?.id || 0) + 1,
            league_id: leagueId,
            kind: "archive",
            text: "Liga cancelada en inscripción",
            detail: `${cancelledParticipants} participantes · ${cancelledPicks} picks`,
            created_at: new Date().toISOString(),
          });
          return {
            archived: true,
            league_id: leagueId,
            name: leagueName,
            participants: cancelledParticipants,
            picks: cancelledPicks,
          };
        }
        if (path === "rpc/create_league") {
          const body = bodyOf(init);
          const budget = body.p_budget === null || body.p_budget === undefined ? 100 : Number(body.p_budget);
          if (!Number.isInteger(budget) || budget <= 0) {
            return settingsError("El presupuesto debe ser mayor que 0.");
          }
          const min = normalizeMin(body.p_min_spend);
          if (min !== null && min > budget) {
            return settingsError(`El mínimo debe estar entre 0 y el presupuesto (${budget}).`);
          }
          const recommended = recommendedMax(budget, min, 10);
          if (recommended < 8) {
            return settingsError(`La lista activa y el presupuesto no dan capacidad para 8 participantes (máximo recomendado: ${recommended}).`);
          }
          const max = body.p_max_participants === null || body.p_max_participants === undefined
            ? recommended
            : Number(body.p_max_participants);
          if (!Number.isInteger(max) || max < 8 || max > 100) {
            return settingsError("El máximo de participantes debe estar entre 8 y 100.");
          }
          leagueName = String(body.p_name || leagueName).trim() || leagueName;
          cancelled = false;
          leagueSettings.budget = budget;
          leagueSettings.min_spend = min;
          leagueSettings.max_participants = max;
          return {
            league_id: leagueId,
            name: leagueName,
            season: body.p_season || null,
            token: "demo-token-1234",
            budget,
            min_spend: min,
            max_participants: max,
            recommended_max_participants: recommended,
          };
        }
        if (path === "rpc/make_pick") {
          try {
            const body = typeof init.body === "string" ? JSON.parse(init.body) : {};
            const entry = entries.find((item) => item.id === body.p_league_entry_id);
            const slot = order[picks.length];
            if (!entry || !slot) return { ok: false };
            picks.push({
              id: crypto.randomUUID(),
              league_id: leagueId,
              league_entry_id: entry.id,
              participant_id: slot.participant_id,
              pick_number: slot.pick_number,
              round: slot.round,
              kind: "normal",
              price: entry.price,
              created_by: "participant",
              request_id: body.p_request_id,
              created_at: new Date().toISOString(),
            });
            return {
              pick_id: picks.at(-1).id,
              participant_id: slot.participant_id,
              participant_name: participants.find((item) => item.id === slot.participant_id)?.name,
              league_entry_id: entry.id,
              entry_name: entry.name,
              kind: "normal",
              price: entry.price,
            };
          } catch (error) {
            return { ok: false };
          }
        }
        if (path === "rpc/restore_participant") {
          let body = {};
          try {
            body = typeof init.body === "string" ? JSON.parse(init.body) : {};
          } catch (error) {
            body = {};
          }
          if (body.p_secret === "mock-secret" && participants[0]) {
            return {
              league_id: leagueId,
              league_name: leagueName,
              league_status: state,
              participant_id: participants[0].id,
              name: participants[0].name,
            };
          }
          return {
            __error: {
              status: 400,
              message: "El secreto no es válido o ha caducado. Pide uno nuevo al admin.",
            },
          };
        }
        if (path === "rpc/regenerate_participant_secret") {
          let body = {};
          try {
            body = typeof init.body === "string" ? JSON.parse(init.body) : {};
          } catch (error) {
            body = {};
          }
          const participant = participants.find((item) => item.id === body.p_participant_id) || participants[0];
          if (!participant) {
            return { __error: { status: 400, message: "El participante no existe." } };
          }
          return {
            participant_id: participant.id,
            name: participant.name,
            secret: "0123456789abcdef0123456789abcdef",
          };
        }
        if (path === "admins") {
          return admin ? (objectMode ? { user_id: sessionUser.id } : [{ user_id: sessionUser.id }]) : null;
        }
        if (path === "leagues") {
          if (noLeague || cancelled) return objectMode ? null : [];
          return objectMode ? leagueRow() : [leagueRow()];
        }
        if (path === "entries") {
          return admin ? masterEntries : masterEntries.filter((entry) => !entry.retired_at);
        }
        if (path === "dataset_meta") {
          const active = masterEntries.filter((entry) => !entry.retired_at);
          return {
            singleton: true,
            schema_version: 1,
            data_version: "2026-12-05",
            product: "Draft Nacional Dobles",
            format: "National Dex Doubles",
            entry_count: active.length,
            mega_count: active.filter((entry) => entry.is_mega).length,
            min_participants: 8,
            max_participants: leagueSettings.max_participants,
            recommended_max_participants: recommendedMax(leagueSettings.budget, leagueSettings.min_spend, 10),
            rounds: 10,
            budget: leagueSettings.budget,
            min_spend: leagueSettings.min_spend,
            types: catalog.types,
            updated_at: new Date().toISOString(),
          };
        }
        if (path === "entry_history") return admin ? entryHistory : [];
        if (path === "league_entries") return noLeague ? [] : entries;
        if (path === "participants") return noLeague ? [] : participants;
        if (path === "league_order") return noLeague ? [] : order;
        if (path === "picks") return noLeague ? [] : picks;
        if (path === "penalty_queue") return [];
        if (path === "history") return noLeague ? [] : history;
        if (path === "league_invite_tokens") {
          if (noLeague) return objectMode ? null : [];
          return objectMode ? { token: "demo-token-1234" } : [{ token: "demo-token-1234" }];
        }
        if (path.startsWith("rpc/")) {
          const name = path.slice(4);
          return rpcResults[name] ?? { ok: true };
        }
        return null;
      }

      const realFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const raw = typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input?.url || String(input);
        const url = new URL(raw, window.location.href);
        if (url.hostname !== "fake.supabase.co") return realFetch(input, init);
        if (url.pathname.startsWith("/auth/v1/user")) {
          return new Response(JSON.stringify(sessionUser), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        const accept = String(init?.headers?.Accept || init?.headers?.accept || "");
        const body = responseFor(url, init);
        if (body === null) {
          return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (body && body.__error) {
          return new Response(JSON.stringify({ message: body.__error.message }), {
            status: body.__error.status,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      };

      window.__mock = {
        get catalog() { return catalog; },
        get participants() { return participants; },
        get entries() { return entries; },
        get masterEntries() { return masterEntries; },
        get entryHistory() { return entryHistory; },
        get picks() { return picks; },
      };

      window.addEventListener("DOMContentLoaded", async () => {
        catalog = await realFetch("../data/pokedex.json").then((response) => response.json());
        build();
        const script = document.createElement("script");
        script.type = "module";
        script.src = "app.js";
        document.body.appendChild(script);
      });
    })();