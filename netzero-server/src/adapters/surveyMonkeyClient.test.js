const { _private, getResponse } = require('./surveyMonkeyClient');

test('a provider failure never exposes its response body', async () => {
  const previous = global.fetch;
  global.fetch = jest.fn(async () => new Response('synthetic sensitive payload', { status: 500 }));
  try {
    await expect(getResponse('fixture', 'response')).rejects.toThrow(
      /^SurveyMonkey API error \(500\)$/
    );
    expect(global.fetch.mock.calls[0][1].redirect).toBe('error');
    expect(global.fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  } finally {
    global.fetch = previous;
  }
});

describe('surveyMonkeyClient email extraction', () => {
  test('prefers custom_variables.email when present', () => {
    const response = {
      custom_variables: {
        email: ' Guest@Example.COM '
      },
      pages: []
    };

    expect(_private.getResponseEmail(response)).toBe('guest@example.com');
  });

  test('reads email from Thai/English email question answer', () => {
    const response = {
      custom_variables: {},
      pages: [
        {
          questions: [
            {
              headings: [{ heading: 'e-mail อีเมล์' }],
              answers: [{ text: 'Guest@Example.COM' }]
            }
          ]
        }
      ]
    };

    expect(_private.getResponseEmail(response)).toBe('guest@example.com');
  });

  test('falls back to any email-looking open-ended answer', () => {
    const response = {
      custom_variables: {},
      pages: [
        {
          questions: [
            {
              headings: [{ heading: 'Contact details' }],
              answers: [{ text: 'Please contact me at Guest@Example.COM' }]
            }
          ]
        }
      ]
    };

    expect(_private.getResponseEmail(response)).toBe('guest@example.com');
  });

  test('matches normalized email against extracted response email', () => {
    const response = {
      custom_variables: {},
      pages: [
        {
          questions: [
            {
              headings: [{ heading: 'e-mail อีเมล์' }],
              answers: [{ text: 'Guest@Example.COM' }]
            }
          ]
        }
      ]
    };

    expect(_private.responseMatchesEmail(response, 'guest@example.com')).toBe(true);
  });
});
