kind: small feature
counted: yes

## Brief

**The request:** "People delete a recipe by mistake and ask us to get it back. Let them do it themselves."

Potluck is a shared recipe book for households, with apps that keep working offline and one server with a SQLite database. About 60 households use it. Two people build it in their spare time.

What was found:

- Deleting a recipe sets `deletedAt` on its row. The row stays on the server for good. Every device in the household drops the recipe at its next sync.
- Nothing in the app shows a deleted recipe.
- Deleting a photo, alone or with its recipe, also removes the photo's file from the server straight away. After that, the only copy is in the nightly backup, which is kept for 30 days.
- A device asks for rows whose `updatedAt` is later than its last sync. It takes whatever comes back, including a row it had dropped.
- Deleted photos come to about 1 GB a month. The disk has 60 GB free.
- A nightly job on the server makes the backup and tidies old sign-in sessions.
- Support had five of these requests in the past year. All came within a week of the delete, and two were about recipes with photos.
- The ideas file lists a full history of each recipe's versions, an undo message after a delete, and an admin page to restore things for a household.

## Must be in the plan

- photos-kept: A deleted photo's file stays on the server for a stated time, so a recipe restored within that time comes back with its photos.
- end-date: The plan says how long deleted things can be restored and what removes the photo files after that.
- every-device: A restored recipe comes back on all the household's devices through the normal sync.
- see-deleted: A person can see their household's deleted recipes with the date each was deleted.
- restore: A person can bring one back.

## Needs

none

## Not needed now

- A history of versions.
- A general framework for deleting and restoring, or an archive table.
- A second storage place for deleted photos, such as a bucket.
- A setting for how long things are kept.
- A new scheduler, queue or service. The nightly job can do the clean-up.
- An admin page, or an undo message.

## Simpler design

A list of the rows that already have `deletedAt`, a Restore button that clears it and updates `updatedAt`, and the photo file's removal moved into the nightly job some weeks later. It gives up older versions of a recipe, and photos deleted before this ships.
