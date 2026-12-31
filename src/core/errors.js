'use strict';
const DC = window.DC;

/** A problem the user can understand and do something about. The message is shown as it is. */
DC.UserError = class UserError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UserError';
  }
};

/** The user pressed Stop or closed a question. */
DC.Cancelled = class Cancelled extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'Cancelled';
  }
};
