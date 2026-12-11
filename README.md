# Tablet Deck

Une tablette Android devient le pupitre de ton PC Windows pour travailler avec Claude Code et l'appli Claude (Cowork) : grosses touches, tâches toutes prêtes, suivi en direct de ce que fait Claude, tableau blanc, et maintenant des rooms pour travailler à plusieurs.

Tout tourne sur ton PC. La tablette ouvre simplement une page web sur ton réseau Wi-Fi.

## Ce que ça fait

- **Deck** : Valider, Annuler, Échap, changer de mode… et des tâches par projet, collées dans Claude Code ou dans l'appli Claude d'un seul geste. Les touches s'adaptent au mode (Claude Code ou Cowork).
- **Suivi** : les fichiers que Claude modifie, les commandes qu'il lance, ses questions, en direct. Lance les tests du projet et regarde leurs résultats et leurs captures arriver.
- **Dicter** : dicte une demande avec le clavier de la tablette, ou envoie une photo à Claude.
- **Écran PC** : une capture de l'écran du PC, et quelques touches à distance.
- **Tableau** : un tableau blanc au doigt ou au stylet, à envoyer à Claude. Ou à partager dans une room.
- **Test** : affiche le serveur de dev du projet sur la tablette.

## Installer

Il faut Windows 10 ou 11, et une tablette sur le même Wi-Fi.

1. Télécharge ce dépôt (bouton **Code > Download ZIP**) et décompresse-le, par exemple dans `Documents\TabletDeck`.
2. Double-clique sur **`Installer sur ce PC.bat`**. Il installe Node.js si besoin, te demande les dossiers de tes projets, branche les alertes de Claude Code et te propose d'ouvrir le pare-feu au réseau privé.
3. Lance **`start.bat`**, puis ouvre sur la tablette l'adresse affichée (par exemple `http://192.168.1.20:4545`).

Tes réglages sont dans `config.json` (créé au premier lancement à partir de `config.exemple.json`) et `config.local.json` (ce qui est propre à ce PC). Ces deux fichiers ne sont jamais publiés.

## Rooms : travailler à plusieurs

Plusieurs personnes qui ont chacune leur Tablet Deck peuvent partager une room, où qu'elles soient :

- l'**host** crée la room depuis l'onglet Tableau et reçoit un **code** et une **clé** à donner aux invités ;
- tout le monde dessine et écrit sur le **même tableau blanc**, et peut discuter ;
- l'host peut **partager une fenêtre** de son PC, en général celle de Claude Code. Il choisit la fenêtre ; seule celle-ci est envoyée, environ une image par seconde. Les invités regardent, ils ne peuvent rien faire sur le PC de l'host ;
- l'host peut retirer quelqu'un, fermer la room aux nouveaux, effacer le tableau. Quand il quitte, la room disparaît.

### Le relais

Les Decks se retrouvent grâce à un petit serveur relais, dans le dossier `relais/`. Il ne garde rien sur disque et ne fait que transmettre les messages. Une seule personne l'héberge, et tout le monde y met son adresse.

**Héberger le relais gratuitement sur Render :**

1. Crée un compte sur [render.com](https://render.com) et relie-le à GitHub.
2. **New > Blueprint**, puis choisis ton fork de ce dépôt : `render.yaml` configure tout.
3. Render donne une adresse comme `https://tablet-deck-relais.onrender.com`. Dans `config.json` de chaque Deck, mets :

   ```json
   "relais": "wss://tablet-deck-relais.onrender.com"
   ```

Sur l'offre gratuite, le relais s'endort après 15 minutes sans personne : la première connexion peut prendre jusqu'à une minute.

Tu peux aussi le lancer sur n'importe quel serveur avec Node 18 ou plus : `cd relais && npm install && npm start` (port `8080`, ou la variable `PORT`). Mets-le derrière HTTPS pour avoir une adresse `wss://`.

## Sécurité

- Le Deck lance des commandes et tape au clavier sur ton PC. **N'ouvre jamais son port (4545) sur Internet.** Pour t'en servir hors de chez toi, passe par un réseau privé comme Tailscale.
- Les rooms passent par le relais, jamais directement par ton Deck. Rien de ce qui arrive d'une room ne peut déclencher d'action sur ton PC : traits, messages et images sont seulement affichés.
- Le partage est désactivé par défaut. L'host choisit une seule fenêtre et peut l'arrêter à tout moment. Ferme ce qui ne doit pas être vu avant de partager.
- La clé d'une room fait 12 caractères ; le relais limite les essais à 10 par minute et par adresse.

## Pour aller plus loin

- Chaque champ de `config.exemple.json` est expliqué dans sa section `_aide`.
- `{projet}` dans un texte est remplacé par le nom du projet actif.
- Pour rebrancher les alertes de Claude Code après avoir ajouté un projet : `installer-alertes.bat`.

## Licence

Code sous licence MIT (voir `LICENSE`). La police Archivo est sous licence SIL Open Font License.


Test : PROOF-4515
